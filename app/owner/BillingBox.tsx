"use client";

import { useState } from "react";
import { LinkResult, ResubscribeAction, makeLinkAndOpenWhatsApp, postPayfastStop, type HeldPaymentItem } from "./BillingPanels";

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
  resubscribeBlockReason: string | null;
  planAmount: number;
}

type Bundle = Parameters<typeof LinkResult>[0]["bundle"];

function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** The billing side of a customer record: anything PayFast-related that needs the owner, and what they can do. */
export default function BillingBox({
  signupId,
  fullName,
  billing,
  onChanged,
}: {
  signupId: string;
  fullName: string;
  billing: BillingDetails;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<Bundle | null>(null);

  async function retry() {
    setBusy("retry");
    setError(null);
    const result = await postPayfastStop("/api/owner/customers/retry-payfast", signupId, fullName);
    if (!result.ok) setError(result.error);
    setBusy(null);
    onChanged();
  }

  const canResubscribe = billing.resubscribeBlockReason === null && !billing.resumeRequestedAt;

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
    !canResubscribe &&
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
            {busy === "retry" ? "Working..." : `Finish the ${billing.pendingAction}`}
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
            {busy === "once-off" ? "Making link..." : "Send one-off payment link"}
          </button>
        </div>
      )}

      {billing.subscriptionEndedAt && !billing.resumeRequestedAt && (
        <p className="text-xs text-brand-500">PayFast subscription cancelled {shortDate(billing.subscriptionEndedAt)}.</p>
      )}

      {/* Resumed after a pause: their restart link. Everyone else: Re-subscribe, with a start date. */}
      {billing.canRestart && billing.resumeRequestedAt && (
        <button
          onClick={() => link("restart")}
          disabled={busy !== null}
          className="self-start rounded-lg border-2 border-brand-500 px-4 py-2.5 text-sm font-semibold text-brand-700 disabled:opacity-60"
        >
          {busy === "restart" ? "Making link..." : "Send restart link again"}
        </button>
      )}
      {canResubscribe && (
        <ResubscribeAction
          signupId={signupId}
          fullName={fullName}
          amount={billing.planAmount}
          onDone={onChanged}
        />
      )}

      {error && <p className="break-words text-sm text-red-700">{error}</p>}
      {made && <LinkResult bundle={made} />}
    </div>
  );
}
