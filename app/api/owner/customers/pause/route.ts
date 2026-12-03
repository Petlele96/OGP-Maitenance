import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { pauseCustomer } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";

export const runtime = "nodejs";

/**
 * Pause a customer. Their PayFast subscription is cancelled (not paused at PayFast, so nothing can quietly resume
 * billing), and they are only marked paused once PayFast confirms. Resuming later starts a new subscription.
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await pauseCustomer(input.signupId, liveControlDeps());
  if (!result.ok) return NextResponse.json({ error: result.error, flagged: result.flagged }, { status: result.flagged ? 502 : 409 });
  return NextResponse.json(result);
}
