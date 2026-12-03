import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { billingStateOf, createPaymentRequest, getSignup } from "@/lib/db";
import { billingBlockReason } from "@/lib/billing-guard";
import { requestLinkBundle } from "@/lib/billing-links";

export const runtime = "nodejs";

/**
 * "Send payment link" on the Payment failed list: a fresh ONE-OFF payment for one billing period - not a retry of
 * the subscription, which carries on as it is. Paying it clears Payment failed.
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const s = await getSignup(input.signupId);
  if (!s) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  const blocked = billingBlockReason(billingStateOf(s));
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  if (s.payment_status !== "active" || s.paused_at) {
    return NextResponse.json({ error: "A one-off payment link is only for an active customer." }, { status: 409 });
  }
  const request = await createPaymentRequest(s.id, "once_off");
  if (!request) return NextResponse.json({ error: "Could not make the payment link." }, { status: 500 });
  return NextResponse.json(requestLinkBundle(req, request, { fullName: s.full_name, whatsappNumber: s.whatsapp_number }));
}
