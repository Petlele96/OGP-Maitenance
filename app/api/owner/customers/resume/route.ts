import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { createPaymentRequest, getSignup, requestResume, resumeSignup } from "@/lib/db";
import { isSubscriberPlan } from "@/lib/plans";
import { requestLinkBundle } from "@/lib/billing-links";

export const runtime = "nodejs";

/**
 * Resume a paused customer.
 *  - Their PayFast subscription was cancelled when they paused: resume on tap means they go into To be scheduled
 *    marked unpaid (still off every route) and get a restart link for a new subscription. The first payment puts them
 *    back on their route.
 *  - EFT or cash, or a pause from before pausing cancelled the subscription at PayFast: just unpaused, as before.
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const s = await getSignup(input.signupId);
  if (!s) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  if (!s.paused_at) return NextResponse.json({ error: "This customer is not paused." }, { status: 409 });
  if (s.payfast_action_pending) {
    return NextResponse.json({ error: "A cancel or pause is still waiting on PayFast. Sort that out first." }, { status: 409 });
  }

  const needsNewSubscription =
    s.payment_method === "payfast" &&
    isSubscriberPlan(s.plan) &&
    (s.payfast_subscription_token === null || s.payfast_subscription_ended_at !== null);

  if (!needsNewSubscription) {
    await resumeSignup(s.id);
    return NextResponse.json({ ok: true, newSubscription: false });
  }

  if (!(await requestResume(s.id))) return NextResponse.json({ error: "Could not resume this customer." }, { status: 409 });
  const request = await createPaymentRequest(s.id, "restart");
  if (!request) return NextResponse.json({ error: "Could not make the restart link." }, { status: 500 });
  return NextResponse.json({
    ok: true,
    newSubscription: true,
    ...requestLinkBundle(req, request, { fullName: s.full_name, whatsappNumber: s.whatsapp_number }),
  });
}
