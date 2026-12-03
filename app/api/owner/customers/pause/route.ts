import { NextRequest, NextResponse } from "next/server";
import { pauseCustomer } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";
import { readSignupId, stopFailed } from "@/lib/owner-route";

export const runtime = "nodejs";

/**
 * Pause a customer. Their PayFast subscription is cancelled (not paused at PayFast, so nothing can quietly resume
 * billing), and they are only marked paused once that is confirmed - by PayFast's API when automatic cancel is on, or
 * by the owner after cancelling it in PayFast's dashboard. Resuming later starts a new subscription.
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await pauseCustomer(input.signupId, liveControlDeps(), { ownerConfirmed: input.cancelledAtPayfast === true });
  if (!result.ok) return stopFailed(result);
  return NextResponse.json(result);
}
