/**
 * The one rule every billing action goes through: nobody who is cancelled, paused or archived is ever billed, and
 * nobody whose cancel or pause is still unconfirmed at PayFast is either. Pure functions - no database, no network -
 * so the rule is unit tested directly (tests/billing.test.ts).
 *
 * "Billing action" = issuing a payment link, a one-off payment link or a restart link, building a PayFast checkout,
 * and activating or reactivating a customer from a PayFast payment notification.
 */

export type PaymentStatus = "booked" | "pending" | "active" | "failed" | "cancelled" | "archived";
export type PayfastAction = "cancel" | "pause";

export interface BillingState {
  status: PaymentStatus;
  /** paused_at is set. */
  paused: boolean;
  /** Paused, and the owner has tapped Resume: off every route until the new subscription is paid. */
  resumeRequested: boolean;
  /** A cancel or pause that PayFast has not confirmed yet (the call failed and is waiting for a retry). */
  pendingAction: PayfastAction | null;
}

/** Why no billing action may run for this customer, or null when it may. */
export function billingBlockReason(s: BillingState): string | null {
  if (s.status === "cancelled") return "This customer is cancelled. Nothing can be billed.";
  if (s.status === "archived") return "This customer is archived. Restore them before billing anything.";
  if (s.pendingAction === "cancel") return "A cancel is waiting for PayFast to confirm. Retry or check PayFast before billing.";
  if (s.pendingAction === "pause") return "A pause is waiting for PayFast to confirm. Retry or check PayFast before billing.";
  if (s.paused && !s.resumeRequested) return "This customer is paused. Resume them first.";
  return null;
}

export function isBillable(s: BillingState): boolean {
  return billingBlockReason(s) === null;
}

/** What the notification handler should do with a PayFast ITN. */
export type ItnAction =
  /** A normal successful payment: activate (or keep active) and record it. */
  | "activate"
  /** The new subscription after a pause or a broken one: activate, store the new token, clear pause and failure flags. */
  | "activate_restart"
  /** A one-off payment for a failed debit: record it and clear the Payment failed flag. Status is not touched. */
  | "settle_once_off"
  /** Money arrived for someone we must not bill: record it, change nothing, and raise it on the main dashboard. */
  | "hold_unexpected"
  /** A recurring debit failed on an active subscription: mark Payment failed (first date kept), stay active. */
  | "mark_failed"
  /** A first payment that never went through (still pending): the existing pending -> failed rule. */
  | "fail_pending"
  /**
   * PayFast says the subscription was cancelled at their end. It never cancels the customer by itself: a cancel or
   * pause the owner started is finished, and otherwise the subscription is only marked ended - the customer stays as
   * they are and shows in Payment failed (not being debited) for the owner to decide. The owner often cancels an old
   * subscription in PayFast's dashboard by hand before re-subscribing the customer, and that must not cancel them.
   */
  | "subscription_ended"
  | "ignore";

export type RequestKind = "once_off" | "restart" | null;

export interface ItnContext {
  /**
   * The notification is about a PayFast subscription that is not the customer's current one (its token differs from
   * the token we hold) - an old subscription replaced by a re-subscribe. It never changes the customer.
   */
  staleSubscription?: boolean;
}

export function decideItn(s: BillingState, payfastStatus: string, requestKind: RequestKind, ctx: ItnContext = {}): ItnAction {
  const blocked = billingBlockReason(s) !== null;

  // An old, replaced subscription: money from it is held for the owner, anything else from it is ignored.
  if (ctx.staleSubscription && requestKind !== "restart") return payfastStatus === "COMPLETE" ? "hold_unexpected" : "ignore";

  if (payfastStatus === "COMPLETE") {
    if (blocked) return "hold_unexpected";
    // A paused customer who tapped Resume is only ever reactivated by the new subscription itself. Any other money
    // for them (an old subscription that should be dead) is held for the owner, not used to put them back on a route.
    if (s.paused && requestKind !== "restart") return "hold_unexpected";
    if (requestKind === "once_off") return "settle_once_off";
    if (requestKind === "restart") return "activate_restart";
    return "activate";
  }

  // PENDING means still processing - never a reason to change anything.
  if (payfastStatus === "PENDING") return "ignore";

  if (payfastStatus === "FAILED") {
    if (s.status === "active" && !s.paused) return "mark_failed";
    if (s.status === "pending") return "fail_pending";
    // Booked (an abandoned payment link), paused, cancelled, archived: nothing to do.
    return "ignore";
  }

  if (payfastStatus === "CANCELLED" && s.status === "active") return "subscription_ended";

  // Unchanged from before: any other outcome on a first payment that never completed fails it.
  if (s.status === "pending") return "fail_pending";

  // Anything unrecognised on anyone else: never change a customer on a status we do not act on.
  return "ignore";
}

export interface ResubscribeCandidate extends BillingState {
  plan: string;
  paymentMethod: string;
}

/** Why this customer cannot be re-subscribed, or null when they can: an active monthly or annual PayFast customer. */
export function resubscribeBlockReason(c: ResubscribeCandidate): string | null {
  const blocked = billingBlockReason(c);
  if (blocked) return blocked;
  if (c.status !== "active") return "Only an active customer can be re-subscribed.";
  if (c.plan !== "monthly" && c.plan !== "annual") return "Re-subscribe is for monthly and annual plans.";
  if (c.paymentMethod !== "payfast") return "This customer pays by EFT or cash, not PayFast.";
  return null;
}
