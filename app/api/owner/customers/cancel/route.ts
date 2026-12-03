import { NextRequest, NextResponse } from "next/server";
import { readSignupId } from "@/lib/owner-route";
import { cancelCustomer } from "@/lib/subscription-control";
import { liveControlDeps } from "@/lib/payfast-control";

export const runtime = "nodejs";

/**
 * Cancel a customer. A live PayFast subscription is cancelled at PayFast first, and the customer is only marked
 * cancelled here once PayFast confirms. If PayFast does not confirm, they are left as they were, flagged, and the
 * error comes back for the owner to see.
 */
export async function POST(req: NextRequest) {
  const input = await readSignupId(req);
  if (input instanceof NextResponse) return input;
  const result = await cancelCustomer(input.signupId, liveControlDeps());
  if (!result.ok) return NextResponse.json({ error: result.error, flagged: result.flagged }, { status: result.flagged ? 502 : 409 });
  return NextResponse.json(result);
}
