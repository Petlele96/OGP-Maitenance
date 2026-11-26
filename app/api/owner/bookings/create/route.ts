import { NextRequest, NextResponse } from "next/server";
import { isAuthorized } from "@/lib/owner-auth";
import { createManualBooking, findCustomersByPhone, generatePaymentLink } from "@/lib/db";
import { manualBookingSchema } from "@/lib/manual-booking";
import { buildBookingMessage } from "@/lib/booking-messages";
import { buildWaMeUrl, toLocalNumber } from "@/lib/phone";

export const runtime = "nodejs";

function siteUrl(req: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, "");
  return req.nextUrl.origin;
}

/**
 * "Add booking": a customer who enquired on WhatsApp. Creates them through the same insertSignup the website uses
 * (booked, monthly, no service day - so they appear in "To be scheduled"), refusing if the number is already a
 * customer in any status. For the card option it also issues the same 7-day /pay/<token> link as "Send payment
 * link"; the pay-later options get no link yet, because it is sent later from Payments due.
 */
export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const parsed = manualBookingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Please check the form." }, { status: 400 });
  }
  const input = parsed.data;

  const whatsappNumber = toLocalNumber(input.whatsappNumber);
  if (!whatsappNumber) return NextResponse.json({ error: "Enter a valid South African cell number" }, { status: 400 });

  // Never a second record for the same person: active, booked, pending, cancelled or archived all count.
  const duplicates = await findCustomersByPhone(whatsappNumber);
  if (duplicates.length > 0) {
    return NextResponse.json(
      { error: "This number is already a customer.", duplicates },
      { status: 409 }
    );
  }

  const signup = await createManualBooking({
    fullName: input.fullName,
    houseNumber: input.houseNumber,
    whatsappNumber,
    phase: input.phase,
    option: input.paymentOption,
    source: input.source,
    notes: input.notes || null,
  });

  let paymentLink: string | null = null;
  let linkExpiresAt: string | null = null;
  let linkFailed = false;
  if (input.paymentOption === "card") {
    const link = await generatePaymentLink(signup.id);
    if (link) {
      paymentLink = `${siteUrl(req)}/pay/${link.token}`;
      linkExpiresAt = link.expiresAt;
    } else {
      linkFailed = true;
    }
  }

  const message = buildBookingMessage(input.paymentOption, input.fullName, paymentLink);
  return NextResponse.json({
    id: signup.id,
    paymentOption: input.paymentOption,
    paymentLink,
    linkExpiresAt,
    linkFailed,
    message,
    // For the card option with no link there is nothing safe to send yet, so no WhatsApp link is offered.
    whatsappUrl: linkFailed ? null : buildWaMeUrl(whatsappNumber, message),
  });
}
