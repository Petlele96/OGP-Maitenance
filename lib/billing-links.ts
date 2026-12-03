import type { NextRequest } from "next/server";
import { buildBillingMessage, type BillingMessageKind } from "./booking-messages";
import { buildWaMeUrl } from "./phone";
import type { PaymentRequest } from "./db";

export function siteUrl(req: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_BASE_URL;
  if (configured) return configured.replace(/\/$/, "");
  return req.nextUrl.origin;
}

/**
 * The /pay link for a one-off or restart request, its message, and the wa.me link that opens WhatsApp with both.
 * Re-subscribe uses the same restart link with its own message (messageKind "resubscribe").
 */
export function requestLinkBundle(
  req: NextRequest,
  request: PaymentRequest,
  customer: { fullName: string; whatsappNumber: string },
  messageKind?: BillingMessageKind
): { payUrl: string; message: string; whatsappUrl: string | null; expiresAt: string } {
  const payUrl = `${siteUrl(req)}/pay/${request.token}`;
  const kind: BillingMessageKind = messageKind ?? (request.kind === "once_off" ? "failed_payment" : "restart");
  const message = buildBillingMessage(kind, customer.fullName, payUrl);
  return { payUrl, message, whatsappUrl: buildWaMeUrl(customer.whatsappNumber, message), expiresAt: request.expiresAt };
}
