import type { PlanId } from "@/lib/plans";
import type { SkipOrMoveReason } from "@/lib/schedule";
import { PHASES } from "@/lib/sort";

export type PaymentMethod = "payfast" | "eft" | "cash";
export type PaymentStatus = "booked" | "pending" | "active" | "failed" | "cancelled" | "archived";

export interface CustomerRow {
  id: string;
  fullName: string;
  houseNumber: string;
  whatsappNumber: string;
  plan: PlanId;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  phase: number | null;
  serviceSlot: number | null;
  scheduledVisitDate: string | null;
  notes: string | null;
  pausedAt: string | null;
  /** Where they came from (whatsapp, poster, ...). Null when it was not recorded. */
  source: string | null;
  /** Days since booking - only for a booked (awaiting payment) customer, null otherwise. */
  awaitingPaymentDays: number | null;
  /** Failed or lapsed payment - same definition as the dashboard's overdue list. */
  overdue: boolean;
}

/** The owner's view of who is paying. "checkout" = started a card checkout and never finished - on no schedule. */
export type CustomerGroup = "subscribed" | "awaiting" | "overdue" | "cancelled" | "checkout" | "archived";

export const MAIN_GROUPS: CustomerGroup[] = ["subscribed", "awaiting", "overdue", "cancelled"];
export const DEFAULT_GROUPS: CustomerGroup[] = ["subscribed", "awaiting"];
export const GROUP_LABELS: Record<CustomerGroup, string> = {
  subscribed: "Subscribed",
  awaiting: "Awaiting payment",
  overdue: "Overdue",
  cancelled: "Cancelled",
  checkout: "Checkout not completed",
  archived: "Archived",
};

export function customerGroup(c: Pick<CustomerRow, "paymentStatus" | "overdue">): CustomerGroup {
  switch (c.paymentStatus) {
    case "archived":
      return "archived";
    case "cancelled":
      return "cancelled";
    case "booked":
      return "awaiting";
    case "pending":
      return "checkout";
    case "failed":
      return "overdue";
    case "active":
      return c.overdue ? "overdue" : "subscribed";
  }
}

export interface CustomerFormState {
  fullName: string;
  houseNumber: string;
  whatsappNumber: string;
  plan: PlanId;
  paymentMethod: PaymentMethod;
  /** Add-customer only: stated every time, blank until chosen. */
  paymentState: "" | "paid" | "awaiting";
  phase: string;
  serviceSlot: string;
  scheduledVisitDate: string;
  notes: string;
}

export const EMPTY_FORM: CustomerFormState = {
  fullName: "",
  houseNumber: "",
  whatsappNumber: "",
  plan: "monthly",
  paymentMethod: "payfast",
  paymentState: "",
  phase: "",
  serviceSlot: "",
  scheduledVisitDate: "",
  notes: "",
};

export const PLAN_LABELS: Record<PlanId, string> = { monthly: "Monthly", annual: "Annual", "once-off": "Once-off" };
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  payfast: "Card (PayFast)",
  eft: "EFT",
  cash: "Cash",
};
export const STATUS_LABELS: Record<PaymentStatus, string> = {
  booked: "Booked",
  pending: "Pending",
  active: "Active",
  failed: "Failed",
  cancelled: "Cancelled",
  archived: "Archived",
};
export const SKIP_REASON_LABELS: Record<SkipOrMoveReason, string> = {
  rain: "Rain",
  gate_locked: "Gate locked",
  dogs_loose: "Dogs loose",
  customer_requested: "Customer requested",
  other: "Other",
  moved: "Moved",
  blocked: "Blocked date",
};

export function formatRand(amount: number): string {
  return `R${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatShortDate(dateKey: string): string {
  return new Date(`${dateKey}T00:00:00`).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export function formToPayload(form: CustomerFormState) {
  return {
    fullName: form.fullName.trim(),
    houseNumber: form.houseNumber.trim(),
    whatsappNumber: form.whatsappNumber.trim(),
    plan: form.plan,
    paymentMethod: form.paymentMethod,
    ...(form.paymentState !== "" ? { paymentState: form.paymentState } : {}),
    phase: form.phase.trim() === "" ? null : Number(form.phase),
    serviceSlot: form.plan !== "once-off" && form.serviceSlot.trim() !== "" ? Number(form.serviceSlot) : null,
    scheduledVisitDate: form.plan === "once-off" && form.scheduledVisitDate.trim() !== "" ? form.scheduledVisitDate : null,
    notes: form.notes.trim() === "" ? null : form.notes.trim(),
  };
}

export function customerToForm(c: CustomerRow): CustomerFormState {
  return {
    fullName: c.fullName,
    houseNumber: c.houseNumber,
    whatsappNumber: c.whatsappNumber,
    plan: c.plan,
    paymentMethod: c.paymentMethod,
    paymentState: "",
    phase: c.phase === null ? "" : String(c.phase),
    serviceSlot: c.serviceSlot === null ? "" : String(c.serviceSlot),
    scheduledVisitDate: c.scheduledVisitDate ?? "",
    notes: c.notes ?? "",
  };
}

export function CustomerFields({
  form,
  onChange,
  askPaymentState = false,
}: {
  form: CustomerFormState;
  onChange: (patch: Partial<CustomerFormState>) => void;
  /** True on "Add customer": asks outright whether they have already paid. */
  askPaymentState?: boolean;
}) {
  return (
    <div className="flex flex-col gap-3">
      <input
        value={form.fullName}
        onChange={(e) => onChange({ fullName: e.target.value })}
        placeholder="Full name"
        className="rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900 outline-none focus:border-brand-500"
      />
      <div className="flex gap-2">
        <input
          value={form.houseNumber}
          onChange={(e) => onChange({ houseNumber: e.target.value })}
          placeholder="House number"
          className="flex-1 rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900 outline-none focus:border-brand-500"
        />
        <select
          value={form.phase}
          onChange={(e) => onChange({ phase: e.target.value })}
          className="rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900"
        >
          {/* Adding a customer: a phase must be chosen. Editing: a customer with no phase yet can stay without one. */}
          <option value="" disabled={askPaymentState}>
            {askPaymentState ? "Select phase" : "No phase set"}
          </option>
          {PHASES.map((p) => (
            <option key={p} value={p}>
              Phase {p}
            </option>
          ))}
        </select>
      </div>
      <input
        value={form.whatsappNumber}
        onChange={(e) => onChange({ whatsappNumber: e.target.value })}
        placeholder="WhatsApp number"
        className="rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900 outline-none focus:border-brand-500"
      />
      <div className="flex gap-2">
        <select
          value={form.plan}
          onChange={(e) => onChange({ plan: e.target.value as PlanId, serviceSlot: "", scheduledVisitDate: "" })}
          className="flex-1 rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900"
        >
          <option value="monthly">Monthly</option>
          <option value="annual">Annual</option>
          <option value="once-off">Once-off</option>
        </select>
        <select
          value={form.paymentMethod}
          onChange={(e) => onChange({ paymentMethod: e.target.value as PaymentMethod })}
          className="flex-1 rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900"
        >
          <option value="payfast">Card (PayFast)</option>
          <option value="eft">EFT</option>
          <option value="cash">Cash</option>
        </select>
      </div>
      {askPaymentState && (
        <fieldset className="rounded-xl border border-brand-200 px-3 py-2.5">
          <legend className="px-1 text-xs font-semibold text-brand-600">Payment status (required)</legend>
          <div className="flex flex-col gap-1.5 text-sm text-brand-900">
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="paymentState"
                checked={form.paymentState === "paid"}
                onChange={() => onChange({ paymentState: "paid" })}
              />
              Already paid
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="paymentState"
                checked={form.paymentState === "awaiting"}
                onChange={() => onChange({ paymentState: "awaiting" })}
              />
              Awaiting payment
            </label>
          </div>
        </fieldset>
      )}
      {form.plan === "once-off" ? (
        <label className="text-xs text-brand-500">
          Visit date (optional - leave blank for 3 working days from now)
          <input
            type="date"
            value={form.scheduledVisitDate}
            onChange={(e) => onChange({ scheduledVisitDate: e.target.value })}
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900"
          />
        </label>
      ) : (
        <label className="text-xs text-brand-500">
          Service slot 1-14 (optional - leave blank and schedule them from the dashboard)
          <input
            type="number"
            min={1}
            max={14}
            value={form.serviceSlot}
            onChange={(e) => onChange({ serviceSlot: e.target.value })}
            className="mt-1 w-full rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900"
          />
        </label>
      )}
      <textarea
        value={form.notes}
        onChange={(e) => onChange({ notes: e.target.value })}
        placeholder="Notes - gate code, dogs, where the tap is..."
        rows={2}
        className="rounded-xl border border-brand-200 px-3 py-2.5 text-sm text-brand-900 outline-none focus:border-brand-500"
      />
    </div>
  );
}
