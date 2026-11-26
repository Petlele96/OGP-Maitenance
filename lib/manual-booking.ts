import { z } from "zod";
import { MIN_PHASE, MAX_PHASE } from "./sort";
import { toWhatsAppNumber } from "./phone";
import type { ManualPaymentOption } from "./booking-messages";

/**
 * "Add booking" on the owner dashboard: a customer who enquired on WhatsApp instead of booking on the website.
 * The three payment options are the same three the website offers.
 */

export const PAYMENT_OPTIONS: { value: ManualPaymentOption; label: string; hint: string }[] = [
  { value: "card", label: "Card subscription", hint: "A secure payment link is made now" },
  { value: "service_day", label: "Pay on service day", hint: "Link is sent after the first service" },
  { value: "month_end", label: "Payday / month end", hint: "Link is sent on payday" },
];

/** Where a customer came from, kept on their record to see which channel converts best. */
export const BOOKING_SOURCES = ["whatsapp", "poster", "referral", "website", "walk_up", "other"] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const SOURCE_LABELS: Record<BookingSource, string> = {
  whatsapp: "WhatsApp",
  poster: "Poster",
  referral: "Referral",
  website: "Website",
  walk_up: "Walk-up",
  other: "Other",
};

export function sourceLabel(source: string | null): string {
  return source && source in SOURCE_LABELS ? SOURCE_LABELS[source as BookingSource] : "Not recorded";
}

export const manualBookingSchema = z.object({
  fullName: z.string().trim().min(2, "Enter the customer's name").max(120),
  // Typed any normal way (0731234567, +27 73 123 4567, 27731234567): checked here, stored in the local form.
  whatsappNumber: z
    .string()
    .trim()
    .refine((v) => toWhatsAppNumber(v) !== null, "Enter a valid South African cell number"),
  // The website calls this the house number; in Platinum Village it is the stand number.
  houseNumber: z.string().trim().min(1, "Enter the stand number").max(50),
  phase: z
    .number({ required_error: "Choose a phase", invalid_type_error: "Choose a phase" })
    .int("Choose a phase")
    .min(MIN_PHASE, "Choose a phase")
    .max(MAX_PHASE, "Choose a phase"),
  paymentOption: z.enum(["card", "service_day", "month_end"], { errorMap: () => ({ message: "Choose a payment option" }) }),
  source: z.enum(BOOKING_SOURCES, { errorMap: () => ({ message: "Choose where they came from" }) }),
  notes: z.string().trim().max(2000).optional(),
});

export type ManualBookingInput = z.infer<typeof manualBookingSchema>;
