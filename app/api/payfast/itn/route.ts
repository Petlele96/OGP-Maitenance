import { NextRequest, NextResponse } from "next/server";
import { verifyItn } from "@/lib/payfast";
import {
  getSignup,
  getSignupByMPaymentId,
  getPaymentRequestById,
  activateSignup,
  activateRestart,
  markSignupFailed,
  markPaymentFailed,
  markPaymentRequestPaid,
  clearPaymentFailed,
  recordPayment,
  holdPayment,
  bookOnceOffVisit,
  billingStateOf,
  controlStore,
} from "@/lib/db";
import { decideItn, type RequestKind } from "@/lib/billing-guard";
import { PLANS, isPlanId, isSubscriberPlan } from "@/lib/plans";

export const runtime = "nodejs";

function sourceIp(req: NextRequest): string | null {
  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]?.trim() ?? null;
  return null;
}

/** PayFast's ITN carries no documented failure-reason field, so take one if it is ever present and say so if not. */
function failureReason(data: Record<string, string>): string {
  const given = data.reason || data.status_reason || data.failure_reason;
  return given ? `PayFast: ${given}` : "PayFast reported the debit as failed (no reason given)";
}

function customerStateLabel(state: ReturnType<typeof billingStateOf>): string {
  if (state.status === "cancelled") return "cancelled";
  if (state.status === "archived") return "archived";
  if (state.pendingAction) return `${state.pendingAction} waiting on PayFast`;
  if (state.paused) return "paused";
  return state.status;
}

/**
 * PayFast notify_url. This is the ONLY place a signup is ever marked 'active' - the return_url the browser lands on
 * is just UX and is never trusted as proof of payment. Returns non-2xx on any validation failure so PayFast retries.
 *
 * What happens is decided by decideItn (lib/billing-guard.ts) so the rules are unit tested. The one that matters
 * most: money for a cancelled, paused or archived customer is recorded and held for the owner on the main dashboard -
 * it never reactivates them.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const params = new URLSearchParams(rawBody);
  const mPaymentId = params.get("m_payment_id") ?? params.get("custom_str1");

  if (!mPaymentId) {
    return NextResponse.json({ error: "Missing m_payment_id" }, { status: 400 });
  }

  // A one-off or restart checkout uses its payment request id as m_payment_id. Everything else uses the signup id.
  const request = await getPaymentRequestById(mPaymentId);
  const signup = request ? await getSignup(request.signupId) : await getSignupByMPaymentId(mPaymentId);
  if (!signup || !isPlanId(signup.plan)) {
    return NextResponse.json({ error: "Unknown signup" }, { status: 404 });
  }

  const plan = PLANS[signup.plan];
  const result = await verifyItn(rawBody, sourceIp(req), { amount: plan.amount });

  if (!result.valid) {
    console.error("PayFast ITN rejected", { signupId: signup.id, reasons: result.reasons });
    return NextResponse.json({ error: "Invalid notification", reasons: result.reasons }, { status: 400 });
  }

  // A restart request that has already been paid is now just the customer's subscription: later debits on it are
  // ordinary payments.
  const requestKind: RequestKind = request ? (request.kind === "restart" && request.paidAt ? null : request.kind) : null;
  const state = billingStateOf(signup);
  const paymentStatus = result.data.payment_status;
  // A notification from an old subscription - one replaced by a re-subscribe - carries the old token. It must never
  // change the customer (a late "cancelled" for the old one would otherwise undo the new one).
  const itnToken = result.data.token || null;
  const staleSubscription =
    itnToken !== null && signup.payfast_subscription_token !== null && itnToken !== signup.payfast_subscription_token;
  const action = decideItn(state, paymentStatus, requestKind, { staleSubscription });
  const amount = Number.parseFloat(result.data.amount_gross ?? "");
  const pfPaymentId = result.data.pf_payment_id ?? null;

  async function record() {
    if (Number.isFinite(amount)) await recordPayment(signup!.id, amount, pfPaymentId, result.data.signature ?? "");
  }

  switch (action) {
    case "activate": {
      const isFirstActivation = signup.start_date === null;
      await activateSignup(signup.id, result.data.token ?? null);
      await record();
      if (isFirstActivation && !isSubscriberPlan(signup.plan)) await bookOnceOffVisit(signup.id);
      break;
    }
    case "activate_restart":
      await activateRestart(signup.id, result.data.token ?? null);
      await record();
      if (request) await markPaymentRequestPaid(request.id);
      break;
    case "settle_once_off":
      await record();
      await clearPaymentFailed(signup.id);
      if (request) await markPaymentRequestPaid(request.id);
      break;
    case "hold_unexpected":
      // Recorded (it is real money), never reactivated, and raised on the main dashboard until the owner acts.
      await record();
      await holdPayment(
        signup.id,
        Number.isFinite(amount) ? amount : plan.amount,
        pfPaymentId ?? result.data.signature ?? null,
        staleSubscription ? "on an old PayFast subscription that was replaced" : customerStateLabel(state)
      );
      console.error("PayFast ITN: payment received for a customer we must not bill - held for the owner", {
        signupId: signup.id,
        state: customerStateLabel(state),
      });
      break;
    case "mark_failed":
      // A failed debit does not cancel or archive anyone: they stay active and on the schedule, listed under
      // Payment failed until a payment clears it.
      await markPaymentFailed(signup.id, failureReason(result.data));
      break;
    case "fail_pending":
      // Only touches a still-'pending' row (a first checkout that never completed).
      await markSignupFailed(signup.id);
      break;
    case "subscription_ended":
      // The subscription was cancelled on PayFast's side (by the customer, or by the owner in PayFast's dashboard).
      // A cancel or pause the owner started is finished. Otherwise the customer is NOT cancelled: the subscription is
      // marked ended and they show under Payment failed (not being debited), for the owner to decide - the owner
      // cancels an old subscription by hand before re-subscribing a customer, and that must not cancel them.
      if (state.pendingAction === "cancel") await controlStore.markCancelled(signup.id, true);
      else if (state.pendingAction === "pause" || state.paused) await controlStore.markPaused(signup.id, true);
      else await controlStore.markSubscriptionEnded(signup.id);
      break;
    case "ignore":
      if (paymentStatus !== "PENDING") {
        console.error("PayFast ITN: no action taken", { signupId: signup.id, paymentStatus, state: customerStateLabel(state) });
      }
      break;
  }

  return new NextResponse("OK", { status: 200 });
}
