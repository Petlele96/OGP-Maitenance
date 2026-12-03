import type { PayfastAction, PaymentStatus } from "./billing-guard";
import type { SubscriptionApi } from "./payfast-api";

/**
 * Cancel and pause, PayFast first. A customer with a live PayFast subscription is only marked cancelled or paused
 * here once PayFast has confirmed the subscription is cancelled - either the cancel call succeeded, or it failed and
 * a fetch shows PayFast already has it as cancelled. If PayFast cannot confirm, nothing changes except a flag with
 * PayFast's error, so the owner sees it and can retry. Pausing cancels the PayFast subscription too (no PayFast
 * pause, so nothing can quietly resume billing); resuming later starts a new subscription.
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
}

export interface ControlDeps {
  store: ControlStore;
  api: SubscriptionApi;
}

export type ControlResult =
  | { ok: true; payfast: "cancelled" | "already_cancelled" | "nothing_to_cancel" }
  | { ok: false; error: string; flagged: boolean };

function hasLiveSubscription(c: ControlledCustomer): boolean {
  return c.token !== null && !c.subscriptionEnded;
}

async function stopAtPayfast(
  c: ControlledCustomer,
  api: SubscriptionApi
): Promise<{ ok: true; payfast: "cancelled" | "already_cancelled" | "nothing_to_cancel" } | { ok: false; error: string }> {
  if (!c.token || c.subscriptionEnded) return { ok: true, payfast: "nothing_to_cancel" };
  const cancelled = await api.cancel(c.token);
  if (cancelled.ok) return { ok: true, payfast: "cancelled" };
  // The cancel call failed - but if PayFast already has it as cancelled (cancelled in their dashboard, say), that is
  // the confirmation we need.
  const state = await api.fetch(c.token);
  if (state.ok && state.status === "cancelled") return { ok: true, payfast: "already_cancelled" };
  const seen = state.ok ? ` PayFast shows the subscription as: ${state.statusText ?? state.status}.` : "";
  return { ok: false, error: `${cancelled.error ?? "PayFast did not confirm the cancel."}${seen}` };
}

export async function cancelCustomer(id: string, deps: ControlDeps): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  // Already cancelled here with nothing live at PayFast: done. Cancelled here but a live token we never cancelled
  // (cancelled before cancelling went through PayFast): cancel it at PayFast now.
  if (c.status === "cancelled" && !hasLiveSubscription(c)) return { ok: true, payfast: "nothing_to_cancel" };
  const stop = await stopAtPayfast(c, deps.api);
  if (!stop.ok) {
    await deps.store.flagFailed(id, "cancel", stop.error);
    return { ok: false, error: stop.error, flagged: true };
  }
  await deps.store.markCancelled(id, stop.payfast !== "nothing_to_cancel");
  return stop;
}

export async function pauseCustomer(id: string, deps: ControlDeps): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  if (c.status !== "active") return { ok: false, error: "Only an active customer can be paused.", flagged: false };
  if (c.paused && !c.resumeRequested && !hasLiveSubscription(c)) return { ok: true, payfast: "nothing_to_cancel" };
  const stop = await stopAtPayfast(c, deps.api);
  if (!stop.ok) {
    await deps.store.flagFailed(id, "pause", stop.error);
    return { ok: false, error: stop.error, flagged: true };
  }
  await deps.store.markPaused(id, stop.payfast !== "nothing_to_cancel");
  return stop;
}

/**
 * The reconciliation panel's "Cancel at PayFast" for someone who must not be billed but still is: a paused customer
 * is paused properly, anyone else is cancelled.
 */
export async function stopBilling(id: string, deps: ControlDeps): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  if (c.status === "active" && c.paused) return pauseCustomer(id, deps);
  return cancelCustomer(id, deps);
}

/** Retry whichever action is waiting on PayFast. */
export async function retryPendingAction(id: string, deps: ControlDeps): Promise<ControlResult> {
  const c = await deps.store.get(id);
  if (!c) return { ok: false, error: "Customer not found.", flagged: false };
  if (c.pendingAction === "cancel") return cancelCustomer(id, deps);
  if (c.pendingAction === "pause") return pauseCustomer(id, deps);
  return { ok: false, error: "Nothing is waiting on PayFast for this customer.", flagged: false };
}
