import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorized } from "./owner-auth";

const signupIdSchema = z.object({ signupId: z.string().uuid() });

/** Owner auth plus a { signupId } body - the shape of every owner customer action. */
export async function readSignupId(req: NextRequest): Promise<{ signupId: string } | NextResponse> {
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
