import type { PayfastAction, PaymentStatus } from "./billing-guard";
import type { SubscriptionApi } from "./payfast-api";

/**
 * Cancel and pause, PayFast first. A customer with a live PayFast subscription is only marked cancelled or paused
 * here once PayFast has confirmed the subscription is cancelled - either the cancel call succeeded, or it failed and
 * a fetch shows PayFast already has it as cancelled. If PayFast cannot confirm, nothing changes except a flag with
 * PayFast's error, so the owner sees it and can retry. Pausing cancels the PayFast subscription too (no PayFast
 * pause, so nothing can quietly resume billing); resuming later starts a new subscription.
 *
 * Automatic cancelling through PayFast's API is switched OFF until it has passed the sandbox test (autoCancel, from
 * PAYFAST_AUTO_CANCEL=on). While it is off - and whenever the API call fails - the owner cancels the subscription in
 * PayFast's own dashboard and confirms it here (ownerConfirmed). Nothing is marked cancelled or paused on an
 * unconfirmed subscription.
 *
 * The database and the PayFast API are passed in, so tests/billing.test.ts runs this with fakes.
 */

export interface ControlledCustomer {
  id: string;
  status: PaymentStatus;
  paused: boolean;
  resumeRequested: boolean;
  pendingAction: PayfastAction | null;
  /** payfast_subscription_token - null for EFT, cash, and anyone who never completed a PayFast checkout. */
  token: string | null;
  /** We already cancelled this token at PayFast (payfast_subscription_ended_at is set). */
  subscriptionEnded: boolean;
}

export interface ControlStore {
  get(id: string): Promise<ControlledCustomer | null>;
  /** Local cancel: status cancelled, subscription marked ended, any pending flag cleared. */
  markCancelled(id: string, subscriptionStopped: boolean): Promise<void>;
  /** Local pause: paused_at set, subscription marked ended, any pending flag cleared. */
  markPaused(id: string, subscriptionStopped: boolean): Promise<void>;
  /** PayFast did not confirm: leave the customer as they are and record what went wrong. */
  flagFailed(id: string, action: PayfastAction, error: string): Promise<void>;
  /** Re-subscribe: the old subscription is cancelled at PayFast. Status is not touched. */
  markSubscriptionEnded(id: string): Promise<void>;
}

export interface ControlDeps {
  store: ControlStore;
  api: SubscriptionApi;
  /** Cancel through PayFast's API. Off until the sandbox test passes: the owner cancels in PayFast and confirms. */
  autoCancel: boolean;
}

export interface ControlOptions {
  /** The owner says they cancelled this customer's subscription in PayFast's dashboard themselves. */
  ownerConfirmed?: boolean;
}

type StopOutcome = "cancelled" | "already_cancelled" | "nothing_to_cancel" | "owner_confirmed";

export type ControlResult =
  | { ok: true; payfast: StopOutcome }
  /** manualRequired: cancel it in PayFast's dashboard, then send the same request again with ownerConfirmed. */
  | { ok: false; error: string; flagged: boolean; manualRequired?: boolean };

export const MANUAL_CANCEL_MESSAGE =
  "Automatic PayFast cancel is switched off. Cancel this customer's subscription in the PayFast dashboard, then confirm here that you have.";

function hasLiveSubscription(c: ControlledCustomer): boolean {
  return c.token !== null && !c.subscriptionEnded;
}

async function stopAtPayfast(
  c: ControlledCustomer,
  deps: ControlDeps,
  opts: ControlOptions
): Promise<{ ok: true; payfast: StopOutcome } | { ok: false; error: string; manual: boolean }> {
  if (!c.token || c.subscriptionEnded) return { ok: true, payfast: "nothing_to_cancel" };
  if (opts.ownerConfirmed) return { ok: true, payfast: "owner_confirmed" };
  if (!deps.autoCancel) return { ok: false, error: MANUAL_CANCEL_MESSAGE, manual: true };
  const api = deps.api;
  const cancelled = await api.cancel(c.token);
  if (cancelled.ok) return { ok: true, payfast: "cancelled" };
  // The cancel call failed - but if PayFast already has it as cancelled (cancelled in their dashboard, say), that is
  // the confirmation we need.
  const state = await api.fetch(c.token);
  if (state.ok && state.status === "cancelled") return { ok: true, payfast: "already_cancelled" };
  const seen = state.ok ? ` PayFast shows the subscription as: ${state.statusText ?? state.status}.` : "";
  return {
    ok: false,
    error: `${cancelled.error ?? "PayFast did not confirm the cancel."}${seen} If you cancel it in the PayFast dashboard yourself, confirm here.`,
    manual: false,
  };
}

function failure(stop: { error: string; manual: boolean }, flagged: boolean): ControlResult {
  // Whether the call was never made (switched off) or failed, the owner can always finish it by hand.
  return { ok: false, error: stop.error, flagged, manualRequired: true };
}

export async function cancelCustomer(id: string, deps: ControlDeps, opts: ControlOptions = {}): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  // Already cancelled here with nothing live at PayFast: done. Cancelled here but a live token we never cancelled
  // (cancelled before cancelling went through PayFast): cancel it at PayFast now.
  if (c.status === "cancelled" && !hasLiveSubscription(c)) return { ok: true, payfast: "nothing_to_cancel" };
  const stop = await stopAtPayfast(c, deps, opts);
  if (!stop.ok) {
    // Only a call that was made and failed is flagged. Switched off, nothing happened, so nothing is flagged.
    if (!stop.manual) await deps.store.flagFailed(id, "cancel", stop.error);
    return failure(stop, !stop.manual);
  }
  await deps.store.markCancelled(id, stop.payfast !== "nothing_to_cancel");
  return stop;
}

export async function pauseCustomer(id: string, deps: ControlDeps, opts: ControlOptions = {}): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  if (c.status !== "active") return { ok: false, error: "Only an active customer can be paused.", flagged: false };
  if (c.paused && !c.resumeRequested && !hasLiveSubscription(c)) return { ok: true, payfast: "nothing_to_cancel" };
  const stop = await stopAtPayfast(c, deps, opts);
  if (!stop.ok) {
    if (!stop.manual) await deps.store.flagFailed(id, "pause", stop.error);
    return failure(stop, !stop.manual);
  }
  await deps.store.markPaused(id, stop.payfast !== "nothing_to_cancel");
  return stop;
}

/**
 * The reconciliation panel's "Cancel at PayFast" for someone who must not be billed but still is: a paused customer
 * is paused properly, anyone else is cancelled.
 */
export async function stopBilling(id: string, deps: ControlDeps, opts: ControlOptions = {}): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  if (c.status === "active" && c.paused) return pauseCustomer(id, deps, opts);
  return cancelCustomer(id, deps, opts);
}

/** Retry whichever action is waiting on PayFast. */
export async function retryPendingAction(id: string, deps: ControlDeps, opts: ControlOptions = {}): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  if (c.pendingAction === "cancel") return cancelCustomer(id, deps, opts);
  if (c.pendingAction === "pause") return pauseCustomer(id, deps, opts);
  return { ok: false, error: "Nothing is waiting on PayFast for this customer.", flagged: false };
}

/**
 * Re-subscribe, step one: the customer's old (broken) subscription is cancelled at PayFast before a new one is
 * offered, so they can never end up with two. The customer stays active - only the old subscription is marked ended.
 * A failure here changes nothing and flags nothing: re-subscribe simply does not go ahead.
 */
export async function endOldSubscription(id: string, deps: ControlDeps, opts: ControlOptions = {}): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  const stop = await stopAtPayfast(c, deps, opts);
  if (!stop.ok) return failure(stop, false);
  if (stop.payfast !== "nothing_to_cancel") await deps.store.markSubscriptionEnded(id);
  return stop;
}
