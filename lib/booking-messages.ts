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

/**
 * Billing messages, in the same file so all customer wording is in one place. {name} is the first name and {link}
 * the payment link.
 *  - failed_payment: a one-off link after a monthly debit failed. The subscription itself carries on.
 *  - restart: a link that starts a new subscription (after a resume, or when the old one is broken).
 *  - resubscribe: the owner's Re-subscribe, a new subscription for a customer whose payments declined (the owner's
 *    wording). The day they pay becomes their monthly debit date.
 */
export type BillingMessageKind = "failed_payment" | "restart" | "resubscribe";

export const BILLING_MESSAGE_TEMPLATES: Record<BillingMessageKind, string> = {
  failed_payment:
    "Hi {name}, your yard service payment did not go through this month. Here is a link to pay it now: {link}. Your normal monthly debit continues as usual.",
  restart:
    "Hi {name}, OGP Services here. Here is your secure link to restart your yard service subscription: {link}. Your first payment is taken when you complete it, and it continues automatically after that.",
  resubscribe: "Hi {name}, your yard service payment did not go through. Here is a new link to start your subscription again: {link}",
};

export function buildBillingMessage(kind: BillingMessageKind, fullName: string, link: string): string {
  const firstName = fullName.trim().split(/\s+/)[0] || fullName.trim();
  return BILLING_MESSAGE_TEMPLATES[kind].replace("{name}", firstName).replace("{link}", link);
}
