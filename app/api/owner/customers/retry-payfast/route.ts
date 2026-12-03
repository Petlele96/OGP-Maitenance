import { NextRequest, NextResponse } from "next/server";
import { retryPendingAction } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";
import { readSignupId, stopFailed } from "@/lib/owner-route";

export const runtime = "nodejs";

/** Retry a cancel or pause that PayFast did not confirm. */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await retryPendingAction(input.signupId, liveControlDeps(), { ownerConfirmed: input.cancelledAtPayfast === true });
  if (!result.ok) return stopFailed(result);
  return NextResponse.json(result);
}
