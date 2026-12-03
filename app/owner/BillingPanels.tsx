"use client";

import { useState } from "react";
import { buildWhatsAppChatLink } from "@/lib/site";

export interface HeldPaymentItem {
  id: string;
  signupId: string;
  fullName: string;
  houseNumber: string;
  phase: number | null;
  whatsappNumber: string;
  amount: number;
  customerState: string;
  receivedAt: string;
}

export interface PayfastActionItem {
  id: string;
  fullName: string;
  houseNumber: string;
  action: "cancel" | "pause";
  error: string | null;
  failedAt: string;
}

export interface PaymentFailedItem {
  id: string;
  fullName: string;
  houseNumber: string;
  phase: number | null;
  whatsappNumber: string;
  amount: number;
  kind: "failed" | "not_debited" | "overdue";
  firstFailedOn: string;
  daysSince: number;
  reason: string | null;
  lastLinkSentAt: string | null;
}


interface LinkBundle {
  payUrl: string;
  message: string;
  whatsappUrl: string | null;
  expiresAt: string;
}

function shortDate(dateKey: string): string {
  return new Date(`${dateKey.slice(0, 10)}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

function phaseStand(houseNumber: string, phase: number | null): string {
  return phase !== null ? `Phase ${phase}, stand ${houseNumber}` : `Stand ${houseNumber}`;
}

async function post(url: string, body: unknown): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return { ok: res.ok, json: await res.json().catch(() => ({})) };
  } catch {
    return { ok: false, json: { error: "No connection - nothing was changed." } };
  }
}

/**
 * Makes a link on the server, then opens WhatsApp with the message already written. The tab is opened before the
 * request so a phone treats it as the tap's own result, not a blocked popup. If it is blocked anyway, the result
 * stays on screen with a button.
 */
export async function makeLinkAndOpenWhatsApp(
  url: string,
  signupId: string
): Promise<{ ok: true; bundle: LinkBundle; opened: boolean } | { ok: false; error: string }> {
  const tab = window.open("", "_blank");
  const { ok, json } = await post(url, { signupId });
  if (!ok) {
    tab?.close();
    return { ok: false, error: (json.error as string) ?? "Could not make the link." };
  }
  const bundle = json as unknown as LinkBundle;
  fetch("/api/owner/customers/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signupId }),
  }).catch(() => {});
  if (tab && bundle.whatsappUrl) {
    tab.location.href = bundle.whatsappUrl;
    return { ok: true, bundle, opened: true };
  }
  tab?.close();
  return { ok: true, bundle, opened: false };
}

function firstName(fullName: string): string {
  return fullName.trim().split(/\s+/)[0] || fullName.trim();
}

/**
 * Cancel, pause, "try again" and "cancel at PayFast" all stop a PayFast subscription. While automatic PayFast cancel
 * is switched off (or the PayFast call failed), the server answers manualRequired: the owner cancels the subscription
 * in PayFast's dashboard, confirms here, and the same request goes again with that confirmation.
 */
export async function postPayfastStop(
  url: string,
  signupId: string,
  fullName: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  let result = await post(url, { signupId });
  if (!result.ok && result.json.manualRequired) {
    const confirmed = window.confirm(
      `${result.json.error ?? ""}\n\nCancel ${fullName}'s subscription in the PayFast dashboard first.\n\nPress OK only once PayFast shows it as cancelled.`
    );
    if (!confirmed) return { ok: false, error: "Nothing changed. Do this again once you have cancelled the subscription in PayFast." };
    result = await post(url, { signupId, cancelledAtPayfast: true });
  }
  if (!result.ok) return { ok: false, error: (result.json.error as string) ?? "Could not do that." };
  return { ok: true };
}

/**
 * Re-subscribe: one action, on the customer record and in Payment failed. The old subscription is cancelled at
 * PayFast first, then WhatsApp opens with the link and the message already written. No date to pick: the day the
 * customer pays becomes their monthly debit date (PayFast's default).
 */
export function ResubscribeAction({
  signupId,
  fullName,
  amount,
  onDone,
}: {
  signupId: string;
  fullName: string;
  amount: number;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<LinkBundle | null>(null);
  const name = firstName(fullName);

  async function go() {
    setBusy(true);
    setError(null);
    // Opened before the request so a phone treats WhatsApp as the tap's own result, not a blocked popup.
    const tab = window.open("", "_blank");
    const { ok, json } = await post("/api/owner/billing/resubscribe", { signupId, cancelledAtPayfast: needsConfirm && confirmed });
    setBusy(false);
    if (!ok) {
      tab?.close();
      if (json.manualRequired) setNeedsConfirm(true);
      return setError((json.error as string) ?? "Could not make the link.");
    }
    const bundle = json as unknown as LinkBundle;
    setMade(bundle);
    if (tab && bundle.whatsappUrl) tab.location.href = bundle.whatsappUrl;
    else tab?.close();
    onDone();
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="mt-2 w-full rounded-lg border-2 border-brand-500 px-4 py-2 text-sm font-semibold text-brand-700"
      >
        Re-subscribe
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-xl bg-brand-50 p-3 text-sm text-brand-900 ring-1 ring-brand-200">
      <p className="font-semibold">Re-subscribe {fullName}</p>
      <p className="mt-2 text-xs text-brand-800">
        When {name} opens the link they pay R{amount} straight away. That covers the coming month&apos;s service, the same as a new
        signup - it is not arrears. The day they pay becomes their monthly debit date.
      </p>
      <p className="mt-1 text-xs text-brand-600">
        If they also owe for work already done, send that separately with a one-off payment link - never as part of the
        subscription.
      </p>
      <p className="mt-1 text-xs text-brand-600">Their old PayFast subscription is cancelled first, so they can never have two.</p>
      {needsConfirm && (
        <label className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-900 ring-1 ring-amber-300">
          <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 h-4 w-4" />
          I have cancelled {name}&apos;s old subscription in the PayFast dashboard
        </label>
      )}
      {error && <p className="mt-2 break-words text-xs text-red-700">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button
          onClick={go}
          disabled={busy || (needsConfirm && !confirmed)}
          className="flex-1 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
        >
          {busy ? "Making link..." : "Make link and open WhatsApp"}
        </button>
        <button onClick={() => setOpen(false)} className="rounded-lg px-3 py-2 text-sm font-semibold text-brand-600 underline">
          Close
        </button>
      </div>
      {made && <LinkResult bundle={made} />}
    </div>
  );
}

export function LinkResult({ bundle }: { bundle: LinkBundle }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 rounded-lg bg-brand-50 p-2 text-xs text-brand-800">
      <p className="break-all">{bundle.payUrl}</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {bundle.whatsappUrl && (
          <a href={bundle.whatsappUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-brand-600 underline">
            Open WhatsApp
          </a>
        )}
        <button
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(bundle.message);
              setCopied(true);
            } catch {
              setCopied(false);
            }
          }}
          className="font-semibold text-brand-600 underline"
        >
          {copied ? "Message copied" : "Copy message"}
        </button>
        <span className="text-brand-500">Valid until {shortDate(bundle.expiresAt)}</span>
      </div>
    </div>
  );
}

/**
 * Shown above the tabs, on every tab, until dealt with: money taken from someone we are not serving, and cancels or
 * pauses PayFast has not confirmed (they may still be billed).
 */
export function BillingAlerts({
  held,
  actions,
  onChanged,
  onView,
}: {
  held: HeldPaymentItem[];
  actions: PayfastActionItem[];
  onChanged: () => void;
  onView: (id: string) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  if (held.length === 0 && actions.length === 0) return null;

  async function resolve(h: HeldPaymentItem, resolution: "restored" | "refunded" | "handled") {
    const question =
      resolution === "restored"
        ? `Restore ${h.fullName}? They become active and go back on their route. If their PayFast subscription was cancelled, send them a restart link from their record.`
        : resolution === "refunded"
          ? `Mark the R${h.amount} from ${h.fullName} as refunded? Do the refund itself in PayFast first.`
          : `Mark the R${h.amount} from ${h.fullName} as dealt with? It leaves the dashboard.`;
    if (!window.confirm(question)) return;
    setBusy(h.id);
    const { ok, json } = await post("/api/owner/billing/held", { id: h.id, resolution });
    setBusy(null);
    if (!ok) return setErrors((e) => ({ ...e, [h.id]: (json.error as string) ?? "Could not save that." }));
    onChanged();
  }

  async function retry(a: PayfastActionItem) {
    setBusy(a.id);
    const result = await postPayfastStop("/api/owner/customers/retry-payfast", a.id, a.fullName);
    setBusy(null);
    if (!result.ok) return setErrors((e) => ({ ...e, [a.id]: result.error }));
    onChanged();
  }

  return (
    <section className="flex flex-col gap-3">
      {held.map((h) => (
        <div key={h.id} className="rounded-2xl bg-red-600 p-4 text-white shadow-md ring-4 ring-red-300" role="alert">
          <p className="text-base font-black">
            Payment received from {h.fullName}, not serviced: restore or refund
          </p>
          <p className="mt-1 text-sm text-red-50">
            R{h.amount} received {shortDate(h.receivedAt)} while they were {h.customerState}. {phaseStand(h.houseNumber, h.phase)}. They are not
            on any route.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button disabled={busy === h.id} onClick={() => resolve(h, "restored")} className="rounded-lg bg-white px-3 py-2 text-sm font-bold text-red-700 disabled:opacity-60">
              Restore customer
            </button>
            <button disabled={busy === h.id} onClick={() => resolve(h, "refunded")} className="rounded-lg bg-red-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
              I refunded it in PayFast
            </button>
            <button disabled={busy === h.id} onClick={() => resolve(h, "handled")} className="rounded-lg px-3 py-2 text-sm font-semibold text-white underline disabled:opacity-60">
              Dealt with
            </button>
            <button onClick={() => onView(h.signupId)} className="rounded-lg px-3 py-2 text-sm font-semibold text-white underline">
              Open record
            </button>
          </div>
          {errors[h.id] && <p className="mt-2 text-sm font-semibold text-white">{errors[h.id]}</p>}
        </div>
      ))}

      {actions.map((a) => (
        <div key={a.id} className="rounded-2xl bg-amber-50 p-4 shadow-sm ring-2 ring-amber-400" role="alert">
          <p className="text-sm font-bold text-amber-900">
            {a.action === "cancel" ? "Cancel" : "Pause"} for {a.fullName} was NOT confirmed by PayFast - they may still be billed
          </p>
          {a.error && <p className="mt-1 break-words text-xs text-amber-900">{a.error}</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button disabled={busy === a.id} onClick={() => retry(a)} className="rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
              {busy === a.id ? "Working..." : "Finish the " + a.action}
            </button>
            <button onClick={() => onView(a.id)} className="rounded-lg px-3 py-2 text-sm font-semibold text-amber-900 underline">
              Open record
            </button>
          </div>
          {errors[a.id] && <p className="mt-2 break-words text-xs font-semibold text-red-700">{errors[a.id]}</p>}
        </div>
      ))}
    </section>
  );
}

/**
 * Active PayFast customers who are not being paid for: a failed debit, a cancelled subscription, or a payment that never
 * arrived. Separate from Payments due. Two separate actions: a one-off link for what they owe, and Re-subscribe for a
 * working subscription.
 */
export function PaymentFailedPanel({ rows, onChanged, onView }: { rows: PaymentFailedItem[]; onChanged: () => void; onView: (id: string) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [made, setMade] = useState<Record<string, LinkBundle>>({});

  async function send(c: PaymentFailedItem) {
    setBusy(c.id);
    setErrors((e) => ({ ...e, [c.id]: "" }));
    const result = await makeLinkAndOpenWhatsApp("/api/owner/billing/send-once-off", c.id);
    setBusy(null);
    if (!result.ok) return setErrors((e) => ({ ...e, [c.id]: result.error }));
    setMade((m) => ({ ...m, [c.id]: result.bundle }));
    onChanged();
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-sm font-semibold text-brand-900">Payment failed</h2>
      {rows.length === 0 ? (
        <p className="rounded-2xl bg-white p-4 text-sm text-brand-500 shadow-sm ring-1 ring-brand-100">Every PayFast customer is being paid for.</p>
      ) : (
        <ul className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm ring-2 ring-red-200">
          {rows.map((c) => (
            <li key={c.id} className="border-t border-brand-50 pt-3 first:border-0 first:pt-0">
              <button onClick={() => onView(c.id)} className="text-left">
                <p className="font-semibold text-brand-900 underline">{c.fullName}</p>
              </button>
              <p className="text-sm text-brand-700">
                {phaseStand(c.houseNumber, c.phase)} ·{" "}
                <a href={buildWhatsAppChatLink(c.whatsappNumber)} target="_blank" rel="noopener noreferrer" className="text-brand-500 underline">
                  {c.whatsappNumber}
                </a>
              </p>
              <p className="text-xs font-medium text-red-700">
                {c.kind === "failed"
                  ? `R${c.amount} outstanding · first failed ${shortDate(c.firstFailedOn)}`
                  : c.kind === "overdue"
                    ? `No payment received · due ${shortDate(c.firstFailedOn)}`
                    : `Not being debited · PayFast subscription cancelled ${shortDate(c.firstFailedOn)}`}{" "}
                · {c.daysSince} day{c.daysSince === 1 ? "" : "s"} ago
              </p>
              {c.reason && <p className="text-xs text-brand-500">{c.reason}</p>}
              {c.lastLinkSentAt && <p className="text-xs text-brand-500">Link last made {shortDate(c.lastLinkSentAt)}</p>}
              <button
                onClick={() => send(c)}
                disabled={busy === c.id}
                className="mt-2 w-full rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {busy === c.id ? "Making link..." : "Send one-off payment link"}
              </button>
              {errors[c.id] && <p className="mt-1 text-xs text-red-700">{errors[c.id]}</p>}
              {made[c.id] && <LinkResult bundle={made[c.id]} />}
              <ResubscribeAction signupId={c.id} fullName={c.fullName} amount={c.amount} onDone={onChanged} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

interface ReconRow {
  id: string;
  fullName: string;
  houseNumber: string;
  phase: number | null;
  severity: "danger" | "warning" | "info";
  problem: string;
  action: "cancel_at_payfast" | "retry_payfast_action" | "send_restart_link" | "check_payfast" | "none";
  payfastStatus: string | null;
}

/** On demand: asks PayFast about every subscription and lists anyone whose state here does not match. */
export function ReconciliationPanel({ onChanged, onView }: { onChanged: () => void; onView: (id: string) => void }) {
  const [rows, setRows] = useState<ReconRow[] | null>(null);
  const [checked, setChecked] = useState<{ at: string; count: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [made, setMade] = useState<Record<string, LinkBundle>>({});

  async function check() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/owner/billing/reconcile", { cache: "no-store" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Check failed");
      setRows(json.rows);
      setChecked({ at: json.checkedAt, count: json.checked });
    } catch (e) {
      setError((e as Error).message || "Could not check with PayFast.");
    }
    setLoading(false);
  }

  async function act(r: ReconRow) {
    setRowErrors((e) => ({ ...e, [r.id]: "" }));
    // Active but not being billed: Re-subscribe, from their record (it needs a start date).
    if (r.action === "send_restart_link" && r.severity !== "info") return onView(r.id);
    setBusy(r.id);
    if (r.action === "send_restart_link") {
      const result = await makeLinkAndOpenWhatsApp("/api/owner/billing/send-restart", r.id);
      setBusy(null);
      if (!result.ok) return setRowErrors((e) => ({ ...e, [r.id]: result.error }));
      setMade((m) => ({ ...m, [r.id]: result.bundle }));
      return;
    }
    if (r.action === "cancel_at_payfast" && !window.confirm(`Cancel ${r.fullName}'s PayFast subscription? This cannot be undone at PayFast.`)) {
      setBusy(null);
      return;
    }
    const url = r.action === "retry_payfast_action" ? "/api/owner/customers/retry-payfast" : "/api/owner/billing/stop";
    const result = await postPayfastStop(url, r.id, r.fullName);
    setBusy(null);
    if (!result.ok) return setRowErrors((e) => ({ ...e, [r.id]: result.error }));
    onChanged();
    await check();
  }

  const label: Record<ReconRow["action"], string | null> = {
    cancel_at_payfast: "Cancel at PayFast",
    retry_payfast_action: "Finish the cancel or pause",
    send_restart_link: "Send restart link",
    check_payfast: null,
    none: null,
  };
  const tone = { danger: "ring-red-300 bg-red-50", warning: "ring-amber-300 bg-amber-50", info: "ring-brand-200 bg-white" } as const;

  return (
    <section className="flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-brand-900">PayFast check</h2>
          <p className="text-xs text-brand-500">
            {checked
              ? `Checked ${checked.count} customer${checked.count === 1 ? "" : "s"} at ${new Date(checked.at).toLocaleTimeString()}`
              : "Compares every customer here with their PayFast subscription."}
          </p>
        </div>
        <button onClick={check} disabled={loading} className="shrink-0 rounded-lg bg-brand-600 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60">
          {loading ? "Checking..." : "Check with PayFast"}
        </button>
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {rows && rows.length === 0 && <p className="text-sm text-brand-600">Everything matches PayFast.</p>}
      {rows && rows.length > 0 && (
        <ul className="flex flex-col gap-2">
          {rows.map((r) => (
            <li key={r.id} className={`rounded-xl p-3 ring-1 ${tone[r.severity]}`}>
              <button onClick={() => onView(r.id)} className="text-left">
                <p className="text-sm font-semibold text-brand-900 underline">{r.fullName}</p>
              </button>
              <p className="text-xs text-brand-600">{phaseStand(r.houseNumber, r.phase)}</p>
              <p className="mt-1 text-sm text-brand-900">{r.problem}</p>
              {label[r.action] && (
                <button
                  onClick={() => act(r)}
                  disabled={busy === r.id}
                  className="mt-2 rounded-lg bg-brand-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {busy === r.id ? "Working..." : r.action === "send_restart_link" && r.severity !== "info" ? "Open record to re-subscribe" : label[r.action]}
                </button>
              )}
              {rowErrors[r.id] && <p className="mt-1 break-words text-xs text-red-700">{rowErrors[r.id]}</p>}
              {made[r.id] && <LinkResult bundle={made[r.id]} />}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
