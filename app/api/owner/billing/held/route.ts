import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAuthorized } from "@/lib/owner-auth";
import { resolveHeldPayment } from "@/lib/db";

export const runtime = "nodejs";

const schema = z.object({ id: z.string().uuid(), resolution: z.enum(["restored", "refunded", "handled"]) });

/** Close a held payment: restore the customer, or record that it was refunded in PayFast / dealt with. */
export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const done = await resolveHeldPayment(parsed.data.id, parsed.data.resolution);
  if (!done) return NextResponse.json({ error: "That payment was already dealt with." }, { status: 409 });
  return NextResponse.json({ ok: true });
}
