import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorized } from "@/lib/owner-auth";
import { billingStateOf, createPaymentRequest, getSignup } from "@/lib/db";
import { resubscribeBlockReason } from "@/lib/billing-guard";
import { endOldSubscription } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";
import { requestLinkBundle } from "@/lib/billing-links";
import { stopFailed } from "@/lib/owner-route";

export const runtime = "nodejs";

const schema = z.object({
  signupId: z.string().uuid(),
  cancelledAtPayfast: z.boolean().optional(),
});

/**
 * Re-subscribe: puts an active PayFast customer whose payments stopped back on a working subscription.
 *  1. Their old subscription is cancelled at PayFast first, so they can never have two. While automatic PayFast
 *     cancel is switched off, the owner cancels it in PayFast's dashboard and confirms (cancelledAtPayfast).
 *  2. A 7-day link to a NEW subscription, a normal subscription checkout: the plan amount is taken when they pay (the
 *     coming month's service, like a new signup - never arrears), and PayFast debits monthly from that day.
 *  3. The WhatsApp message, already written. When they pay, the new subscription is stored and they are active.
 */
export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Missing customer" }, { status: 400 });
  const { signupId, cancelledAtPayfast } = parsed.data;

  const s = await getSignup(signupId);
  if (!s) return NextResponse.json({ error: "Customer not found" }, { status: 404 });
  const blocked = resubscribeBlockReason({ ...billingStateOf(s), plan: s.plan, paymentMethod: s.payment_method });
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

  const ended = await endOldSubscription(signupId, liveControlDeps(), { ownerConfirmed: cancelledAtPayfast === true });
  if (!ended.ok) return stopFailed(ended);

  const request = await createPaymentRequest(signupId, "restart");
  if (!request) return NextResponse.json({ error: "Could not make the link." }, { status: 500 });
  return NextResponse.json(requestLinkBundle(req, request, { fullName: s.full_name, whatsappNumber: s.whatsapp_number }, "resubscribe"));
}
