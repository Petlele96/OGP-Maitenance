import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { createPaymentRequest, getBillingDetails, getSignup } from "@/lib/db";
import { requestLinkBundle } from "@/lib/billing-links";

export const runtime = "nodejs";

/**
 * "Restart subscription" on the customer record: a link to a NEW PayFast subscription, for an active customer whose
 * subscription failed, was cancelled at PayFast, or who was resumed after a pause. Its first payment activates the
 * new subscription and stores its token.
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const [s, billing] = await Promise.all([getSignup(input.signupId), getBillingDetails(input.signupId)]);
  if (!s || !billing) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  if (billing.blockReason) return NextResponse.json({ error: billing.blockReason }, { status: 409 });
  if (!billing.canRestart) {
    return NextResponse.json({ error: "This customer's subscription is running - there is nothing to restart." }, { status: 409 });
  }
  const request = await createPaymentRequest(s.id, "restart");
  if (!request) return NextResponse.json({ error: "Could not make the restart link." }, { status: 500 });
  return NextResponse.json(requestLinkBundle(req, request, { fullName: s.full_name, whatsappNumber: s.whatsapp_number }));
}
