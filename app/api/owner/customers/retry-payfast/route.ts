import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { retryPendingAction } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";

export const runtime = "nodejs";

/** Retry a cancel or pause that PayFast did not confirm. */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await retryPendingAction(input.signupId, liveControlDeps());
  if (!result.ok) return NextResponse.json({ error: result.error, flagged: result.flagged }, { status: result.flagged ? 502 : 409 });
  return NextResponse.json(result);
}
