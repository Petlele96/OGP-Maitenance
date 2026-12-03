"use client";

import { useState } from "react";
import { LinkResult, makeLinkAndOpenWhatsApp, type HeldPaymentItem } from "./BillingPanels";

export interface BillingDetails {
  blockReason: string | null;
  pendingAction: "cancel" | "pause" | null;
  actionError: string | null;
  actionFailedAt: string | null;
  hasPayfastSubscription: boolean;
  subscriptionEndedAt: string | null;
  resumeRequestedAt: string | null;
  paymentFailedFirstAt: string | null;
  paymentFailedReason: string | null;
  heldPayments: HeldPaymentItem[];
  canRestart: boolean;
}

type Bundle = Parameters<typeof LinkResult>[0]["bundle"];

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The billing side of a customer record: anything PayFast-related that needs the owner, and what they can do. */
export default function BillingBox({
  signupId,
  billing,
  onChanged,
}: {
  signupId: string;
  billing: BillingDetails;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Bundle | null>(null);

  async function retry() {
    setBusy("retry");
    setError(null);
    try {
      const res = await fetch("/api/owner/customers/retry-payfast", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ signupId }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) setError(json.error ?? "PayFast did not confirm.");
    } catch {
      setError("No connection - nothing was changed.");
    }
    setBusy(null);
    onChanged();
  }

  async function link(kind: "once-off" | "restart") {
    setBusy(kind);
    setError(null);
    const result = await makeLinkAndOpenWhatsApp(kind === "once-off" ? "/api/owner/billing/send-once-off" : "/api/owner/billing/send-restart", signupId);
    setBusy(null);
    if (!result.ok) return setError(result.error);
    setMade(result.bundle);
    onChanged();
  }

  const nothingToShow =
    !billing.pendingAction &&
    !billing.paymentFailedFirstAt &&
    billing.heldPayments.length === 0 &&
    !billing.resumeRequestedAt &&
    !billing.canRestart &&
    !billing.subscriptionEndedAt;
  if (nothingToShow) return null;

  return (
    <div className="mt-4 flex flex-col gap-2">
      {billing.heldPayments.map((h) => (
        <p key={h.id} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white">
          R{h.amount} received {shortDate(h.receivedAt)} while they were {h.customerState} - not serviced. Restore or refund from the
          alert at the top of the dashboard.
        </p>
      ))}

      {billing.pendingAction && (
        <div className="rounded-lg bg-amber-50 p-3 ring-2 ring-amber-400">
          <p className="text-sm font-bold text-amber-900">
            {billing.pendingAction === "cancel" ? "Cancel" : "Pause"} not confirmed by PayFast - they may still be billed.
          </p>
          {billing.actionError && <p className="mt-1 break-words text-xs text-amber-900">{billing.actionError}</p>}
          <button onClick={retry} disabled={busy !== null} className="mt-2 rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
            {busy === "retry" ? "Trying PayFast..." : "Try PayFast again"}
          </button>
        </div>
      )}

      {billing.resumeRequestedAt && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 ring-1 ring-red-200">
          Unpaid - resumed {shortDate(billing.resumeRequestedAt)}, waiting for the new subscription. On no route until it is paid.
        </p>
      )}

      {billing.paymentFailedFirstAt && (
        <div className="rounded-lg bg-red-50 p-3 ring-1 ring-red-200">
          <p className="text-sm font-bold text-red-800">Payment failed since {shortDate(billing.paymentFailedFirstAt)}</p>
          {billing.paymentFailedReason && <p className="text-xs text-red-800">{billing.paymentFailedReason}</p>}
          <button
            onClick={() => link("once-off")}
            disabled={busy !== null || billing.blockReason !== null}
            className="mt-2 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
          >
            {busy === "once-off" ? "Making link..." : "Send payment link"}
          </button>
        </div>
      )}

      {billing.subscriptionEndedAt && !billing.resumeRequestedAt && (
        <p className="text-xs text-brand-500">PayFast subscription cancelled {shortDate(billing.subscriptionEndedAt)}.</p>
      )}

      {billing.canRestart && (
        <button
          onClick={() => link("restart")}
          disabled={busy !== null}
          className="self-start rounded-lg border-2 border-brand-500 px-4 py-2.5 text-sm font-semibold text-brand-700 disabled:opacity-60"
        >
          {busy === "restart" ? "Making link..." : billing.resumeRequestedAt ? "Send restart link again" : "Restart subscription"}
        </button>
      )}

      {error && <p className="break-words text-sm text-red-700">{error}</p>}
      {made && <LinkResult bundle={made} />}
    </div>
  );
}
