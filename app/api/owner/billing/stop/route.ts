import { NextRequest, NextResponse } from "next/server";
import { stopBilling } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";
import { readSignupId, stopFailed } from "@/lib/owner-route";

export const runtime = "nodejs";

/** Reconciliation: cancel the PayFast subscription of someone who is cancelled, paused or archived here. */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await stopBilling(input.signupId, liveControlDeps(), { ownerConfirmed: input.cancelledAtPayfast === true });
  if (!result.ok) return stopFailed(result);
  return NextResponse.json(result);
}
