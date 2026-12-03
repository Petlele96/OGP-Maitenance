import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { stopBilling } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";

export const runtime = "nodejs";

/** Reconciliation: cancel the PayFast subscription of someone who is cancelled, paused or archived here. */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await stopBilling(input.signupId, liveControlDeps());
  if (!result.ok) return NextResponse.json({ error: result.error, flagged: result.flagged }, { status: result.flagged ? 502 : 409 });
  return NextResponse.json(result);
}
