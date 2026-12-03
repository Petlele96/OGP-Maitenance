import { NextRequest, NextResponse } from "next/server";
import { cancelCustomer } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";
import { readSignupId, stopFailed } from "@/lib/owner-route";

export const runtime = "nodejs";

/**
 * Cancel a customer. A live PayFast subscription is stopped first, and the customer is only marked cancelled here once
 * that is confirmed: by PayFast's API (only when PAYFAST_AUTO_CANCEL=on), or by the owner, who cancelled it in PayFast's
 * dashboard. Otherwise nothing changes and the page asks the owner to do that (manualRequired).
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await cancelCustomer(input.signupId, liveControlDeps(), { ownerConfirmed: input.cancelledAtPayfast === true });
  if (!result.ok) return stopFailed(result);
  return NextResponse.json(result);
}
