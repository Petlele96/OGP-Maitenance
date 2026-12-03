import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorized } from "./owner-auth";

const signupIdSchema = z.object({ signupId: z.string().uuid(), cancelledAtPayfast: z.boolean().optional() });

/**
 * Owner auth plus a { signupId } body - the shape of every owner customer action. cancelledAtPayfast is the owner's
 * "I have cancelled it in PayFast" confirmation, for the actions that stop a PayFast subscription.
 */
export async function readSignupId(req: NextRequest): Promise<{ signupId: string; cancelledAtPayfast?: boolean } | NextResponse> {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const parsed = signupIdSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Missing signupId" }, { status: 400 });
  return parsed.data;
}

/**
 * The answer when a cancel, pause or re-subscribe could not stop a PayFast subscription. manualRequired tells the page
 * to ask the owner to cancel it in PayFast's dashboard and confirm.
 */
export function stopFailed(result: { error: string; flagged: boolean; manualRequired?: boolean }): NextResponse {
  return NextResponse.json(
    { error: result.error, flagged: result.flagged, manualRequired: result.manualRequired === true },
    { status: result.flagged ? 502 : 409 }
  );
}
