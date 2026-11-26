/**
 * The WhatsApp message sent after a manual booking - one template per payment option, all in this one file so the
 * wording is easy to change. {name} is the customer's first name and {link} the payment link (card option only).
 */

export type ManualPaymentOption = "card" | "service_day" | "month_end";

export const BOOKING_MESSAGE_TEMPLATES: Record<ManualPaymentOption, string> = {
  card: "Hi {name}, thanks for choosing OGP Services. Your yard is booked and we will confirm your service day shortly. Here is your secure payment link to set up your monthly subscription: {link}",
  service_day:
    "Hi {name}, thanks for choosing OGP Services. Your yard is booked and we will confirm your service day shortly. You will receive your payment link after your first service.",
  month_end:
    "Hi {name}, thanks for choosing OGP Services. Your yard is booked and we will confirm your service day shortly. We will send your payment link on payday at month end.",
};

export function buildBookingMessage(option: ManualPaymentOption, fullName: string, link: string | null): string {
  const firstName = fullName.trim().split(/\s+/)[0] || fullName.trim();
  return BOOKING_MESSAGE_TEMPLATES[option].replace("{name}", firstName).replace("{link}", link ?? "");
}
