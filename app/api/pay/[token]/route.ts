import { NextRequest, NextResponse } from "next/server";
import { billingStateOf, getPaymentRequestByToken, getSignup, getSignupByPaymentLinkToken } from "@/lib/db";
import { billingBlockReason } from "@/lib/billing-guard";
import { PLANS, isPlanId } from "@/lib/plans";
import { buildCheckoutFields } from "@/lib/payfast";
import { siteUrl } from "@/lib/billing-links";

export const runtime = "nodejs";

const CONTACT = "Please contact OGP Services on WhatsApp.";

/**
 * The page a payment link points to. Three kinds of link, all 7 days:
 *  - a booked customer's payment link (Stage 2 of book-then-pay): the same subscription checkout /api/signup builds,
 *    under the booking's own id, so the ITN activates that row;
 *  - a one-off payment for a failed debit: a single payment, no subscription;
 *  - a restart link: a new subscription.
 * One-off and restart checkouts use the request's id as PayFast's m_payment_id, so the ITN knows which it was.
 * No link ever builds a checkout for a customer the billing guard blocks (cancelled, paused, archived, or a cancel or
 * pause still waiting on PayFast).
 */
export async function GET(req: NextRequest, { params }: { params: { token: string } }) {
  const base = siteUrl(req);
  const urls = (id: string) => ({
    returnUrl: `${base}/thank-you?id=${id}`,
    cancelUrl: `${base}/cancelled?id=${id}`,
    notifyUrl: `${base}/api/payfast/itn`,
  });

  const signup = await getSignupByPaymentLinkToken(params.token);
  if (signup) {
    if (signup.payment_status !== "booked") {
      const message =
        signup.payment_status === "active"
          ? "This booking has already been paid - you're all set."
          : `This booking is no longer available. ${CONTACT}`;
      return NextResponse.json({ error: message }, { status: 409 });
    }
    if (billingBlockReason(billingStateOf(signup))) {
      return NextResponse.json({ error: `This booking is no longer available. ${CONTACT}` }, { status: 409 });
    }
    if (!signup.payment_link_expires_at || new Date(signup.payment_link_expires_at).getTime() < Date.now()) {
      return NextResponse.json(
        { error: "This payment link has expired. Please contact OGP Services on WhatsApp for a new one." },
        { status: 410 }
      );
    }
    if (!isPlanId(signup.plan)) {
      return NextResponse.json({ error: `Something went wrong. ${CONTACT}` }, { status: 500 });
    }
    const { actionUrl, fields } = buildCheckoutFields({
      signupId: signup.id,
      fullName: signup.full_name,
      whatsappNumber: signup.whatsapp_number,
      plan: PLANS[signup.plan],
      ...urls(signup.id),
    });
    return NextResponse.json({ actionUrl, fields });
  }

  const request = await getPaymentRequestByToken(params.token);
  if (!request) return NextResponse.json({ error: "This payment link isn't valid." }, { status: 404 });
  if (request.paidAt) return NextResponse.json({ error: "This has already been paid - you're all set." }, { status: 409 });
  if (new Date(request.expiresAt).getTime() < Date.now()) {
    return NextResponse.json({ error: "This payment link has expired. Please contact OGP Services on WhatsApp for a new one." }, { status: 410 });
  }

  const customer = await getSignup(request.signupId);
  if (!customer || !isPlanId(customer.plan)) {
    return NextResponse.json({ error: `Something went wrong. ${CONTACT}` }, { status: 500 });
  }
  const blocked = billingBlockReason(billingStateOf(customer));
  if (blocked || customer.payment_status !== "active" || (request.kind === "once_off" && customer.paused_at)) {
    return NextResponse.json({ error: `This payment link is no longer available. ${CONTACT}` }, { status: 409 });
  }

  const plan = PLANS[customer.plan];
  const { actionUrl, fields } = buildCheckoutFields({
    signupId: customer.id,
    paymentId: request.id,
    fullName: customer.full_name,
    whatsappNumber: customer.whatsapp_number,
    // One-off: the same amount and item as their plan, as a single payment (no subscription fields).
    plan: request.kind === "once_off" ? { ...plan, recurring: false, itemName: `${plan.itemName} - missed payment` } : plan,
    ...urls(customer.id),
  });
  return NextResponse.json({ actionUrl, fields });
}
