"use client";

import { useState, type FormEvent } from "react";
import { BOOKING_SOURCES, PAYMENT_OPTIONS, SOURCE_LABELS, type BookingSource } from "@/lib/manual-booking";
import type { ManualPaymentOption } from "@/lib/booking-messages";
import { PHASES } from "@/lib/sort";
import { STATUS_LABELS, type PaymentStatus } from "./CustomerShared";

interface Duplicate {
  id: string;
  fullName: string;
  houseNumber: string;
  phase: number | null;
  status: PaymentStatus;
}

interface Created {
  id: string;
  paymentOption: ManualPaymentOption;
  paymentLink: string | null;
  linkFailed: boolean;
  message: string;
  whatsappUrl: string | null;
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(area);
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * "Add booking": a customer who enquired on WhatsApp. A short form, a duplicate check on the number, and then a panel
 * with the payment link (card option) and a "Send on WhatsApp" button. The customer is saved with no service day and
 * lands in "To be scheduled". Nothing is sent automatically - the owner taps the WhatsApp button.
 */
export default function AddBookingModal({
  onClose,
  onSaved,
  onOpenCustomer,
  onUnauthorized,
}: {
  onClose: () => void;
  /** Called once a booking is saved, so the dashboard and customer list refresh behind the modal. */
  onSaved: () => void;
  onOpenCustomer: (id: string) => void;
  onUnauthorized: () => void;
}) {
  const [fullName, setFullName] = useState("");
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [phase, setPhase] = useState("");
  const [houseNumber, setHouseNumber] = useState("");
  const [paymentOption, setPaymentOption] = useState<ManualPaymentOption | "">("");
  const [source, setSource] = useState<BookingSource>("whatsapp");
  const [notes, setNotes] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<Duplicate[] | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [copied, setCopied] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (!fullName.trim()) return setError("Enter the customer's name.");
    if (!whatsappNumber.trim()) return setError("Enter their WhatsApp number.");
    if (!phase) return setError("Choose a phase.");
    if (!houseNumber.trim()) return setError("Enter the stand number.");
    if (!paymentOption) return setError("Choose a payment option.");

    setSubmitting(true);
    setError(null);
    setDuplicates(null);
    let res: Response;
    try {
      res = await fetch("/api/owner/bookings/create", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          fullName,
          whatsappNumber,
          houseNumber,
          phase: Number(phase),
          paymentOption,
          source,
          notes: notes.trim() || undefined,
        }),
      });
    } catch {
      setSubmitting(false);
      return setError("No connection. Check your signal and try again - nothing was saved.");
    }
    setSubmitting(false);
    if (res.status === 401) return onUnauthorized();
    const json = await res.json().catch(() => ({}));
    if (res.status === 409 && Array.isArray(json.duplicates)) {
      setDuplicates(json.duplicates);
      return;
    }
    if (!res.ok) return setError(json.error ?? "Could not save that booking.");
    setCreated(json as Created);
    onSaved();
  }

  function recordContact(id: string) {
    fetch("/api/owner/customers/contact", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signupId: id }),
    }).catch(() => {});
  }

  const label = "text-xs font-semibold uppercase tracking-wide text-brand-700";
  const field =
    "w-full rounded-xl border border-brand-200 bg-white px-3 py-3 text-base text-brand-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" role="dialog" aria-modal="true" aria-label="Add booking">
      <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-brand-50 p-4 shadow-xl sm:rounded-3xl">
        <header className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-brand-900">{created ? "Booking saved" : "Add booking"}</h2>
          <button onClick={onClose} className="text-sm font-medium text-brand-500 underline">
            {created ? "Done" : "Cancel"}
          </button>
        </header>

        {created ? (
          <div className="flex flex-col gap-3">
            <p className="rounded-xl bg-white p-3 text-sm text-brand-800 ring-1 ring-brand-100">
              Saved with no service day. They are in <span className="font-semibold">To be scheduled</span> - confirm the booking first, then tell
              them their day.
            </p>

            {created.paymentOption === "card" ? (
              created.paymentLink ? (
                <div className="rounded-xl bg-white p-3 ring-1 ring-brand-100">
                  <p className={label}>Payment link (valid 7 days)</p>
                  <p className="mt-1 break-all text-sm text-brand-900">{created.paymentLink}</p>
                  <button
                    onClick={async () => setCopied(await copyText(created.paymentLink!))}
                    className="mt-2 rounded-lg bg-white px-3 py-2 text-xs font-semibold text-brand-700 ring-1 ring-brand-300"
                  >
                    {copied ? "Copied" : "Copy link"}
                  </button>
                </div>
              ) : (
                <p className="rounded-xl bg-amber-50 p-3 text-sm font-medium text-amber-900 ring-1 ring-amber-300">
                  The booking is saved but the payment link could not be made. Open them from the Customers list and use &quot;Send payment link&quot;.
                </p>
              )
            ) : (
              <p className="rounded-xl bg-white p-3 text-sm text-brand-700 ring-1 ring-brand-100">
                No payment link yet. It is sent later from the Payments due list, as the message says.
              </p>
            )}

            <div className="rounded-xl bg-white p-3 ring-1 ring-brand-100">
              <p className={label}>Message</p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-brand-800">{created.message}</p>
            </div>

            {created.whatsappUrl && (
              <a
                href={created.whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => recordContact(created.id)}
                className="rounded-xl bg-brand-600 px-4 py-3 text-center text-base font-semibold text-white"
              >
                Send on WhatsApp
              </a>
            )}
            <button
              onClick={() => {
                onClose();
                onOpenCustomer(created.id);
              }}
              className="text-sm font-semibold text-brand-600 underline"
            >
              Open this customer
            </button>
          </div>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              <span className={label}>Full name</span>
              <input value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={120} autoComplete="off" className={field} />
            </label>

            <label className="flex flex-col gap-1">
              <span className={label}>WhatsApp number</span>
              <input
                value={whatsappNumber}
                onChange={(e) => {
                  setWhatsappNumber(e.target.value);
                  setDuplicates(null);
                }}
                inputMode="tel"
                placeholder="0731234567"
                autoComplete="off"
                className={field}
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1">
                <span className={label}>Phase</span>
                <select value={phase} onChange={(e) => setPhase(e.target.value)} className={field}>
                  <option value="" disabled>
                    Choose
                  </option>
                  {PHASES.map((p) => (
                    <option key={p} value={p}>
                      Phase {p}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={label}>Stand number</span>
                <input value={houseNumber} onChange={(e) => setHouseNumber(e.target.value)} maxLength={50} autoComplete="off" className={field} />
              </label>
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className={`${label} mb-1`}>Payment option</legend>
              {PAYMENT_OPTIONS.map((o) => (
                <button
                  key={o.value}
                  type="button"
                  onClick={() => setPaymentOption(o.value)}
                  aria-pressed={paymentOption === o.value}
                  className={`rounded-xl px-3 py-3 text-left ring-1 ${
                    paymentOption === o.value ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-brand-900 ring-brand-200"
                  }`}
                >
                  <span className="block text-sm font-semibold">{o.label}</span>
                  <span className={`block text-xs ${paymentOption === o.value ? "text-white/80" : "text-brand-600"}`}>{o.hint}</span>
                </button>
              ))}
            </fieldset>

            <label className="flex flex-col gap-1">
              <span className={label}>Source</span>
              <select value={source} onChange={(e) => setSource(e.target.value as BookingSource)} className={field}>
                {BOOKING_SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {SOURCE_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>

            <label className="flex flex-col gap-1">
              <span className={label}>Notes (optional)</span>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={2000} rows={2} className={field} />
            </label>

            {duplicates && (
              <div className="rounded-xl bg-amber-50 p-3 ring-1 ring-amber-300">
                <p className="text-sm font-semibold text-amber-900">
                  This number is already a customer, so no new booking was made.
                </p>
                <ul className="mt-2 flex flex-col gap-2">
                  {duplicates.map((d) => (
                    <li key={d.id} className="flex items-center justify-between gap-2 rounded-lg bg-white p-2 ring-1 ring-amber-200">
                      <span className="min-w-0 text-sm text-brand-900">
                        <span className="font-semibold">{d.fullName}</span>
                        <span className="block text-xs text-brand-600">
                          House {d.houseNumber}
                          {d.phase !== null ? ` · Phase ${d.phase}` : ""} · {STATUS_LABELS[d.status]}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenCustomer(d.id);
                        }}
                        className="shrink-0 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white"
                      >
                        Open customer
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {error && <p className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700">{error}</p>}

            <button
              type="submit"
              disabled={submitting || duplicates !== null}
              className="rounded-xl bg-brand-600 px-4 py-4 text-base font-bold text-white disabled:opacity-60"
            >
              {submitting ? "Saving..." : "Save booking"}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
