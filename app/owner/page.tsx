"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { buildWelcomeLink, buildChaseLink, buildWhatsAppChatLink } from "@/lib/site";
import { AWAITING_PAYMENT_FLAG_DAYS, type SkipOrMoveReason } from "@/lib/schedule";
import ScheduleTab from "./ScheduleTab";
import ReviewsTab from "./ReviewsTab";
import SubscriptionsTab from "./SubscriptionsTab";
import ServiceStatus from "./ServiceStatus";
import PaymentLinkActions from "./PaymentLinkActions";
import { ToBeScheduledPanel, PaymentsDuePanel, CountCard, type ToBeScheduledItem, type PaymentsDueData } from "./BookingQueues";
import IssuesTab from "./IssuesTab";
import CustomerProfile from "./CustomerProfile";
import AddBookingModal from "./AddBookingModal";
import {
  BillingAlerts,
  PaymentFailedPanel,
  ReconciliationPanel,
  type HeldPaymentItem,
  type PayfastActionItem,
  type PaymentFailedItem,
} from "./BillingPanels";
import {
  CustomerFields,
  EMPTY_FORM,
  PLAN_LABELS,
  GROUP_LABELS,
  MAIN_GROUPS,
  DEFAULT_GROUPS,
  customerGroup,
  type CustomerGroup,
  PAYMENT_METHOD_LABELS,
  SKIP_REASON_LABELS,
  formatShortDate,
  formToPayload,
  type CustomerRow,
  type CustomerFormState,
} from "./CustomerShared";

type AuthState = "checking" | "unauthenticated" | "authenticated";
type OwnerTab = "dashboard" | "customers" | "schedule" | "subscriptions" | "messages" | "reviews" | "issues";

interface FailedOrOverdue {
  id: string;
  fullName: string;
  houseNumber: string;
  whatsappNumber: string;
  daysLate: number;
  status: "failed" | "overdue" | "unpaid";
}

interface UnwelcomedCustomer {
  id: string;
  fullName: string;
  houseNumber: string;
  whatsappNumber: string;
  serviceDayLabel: string;
  trackingUrl: string;
}

interface SkippedVisit {
  id: string;
  signupId: string;
  fullName: string;
  houseNumber: string;
  reason: SkipOrMoveReason;
  originalDate: string;
  rescheduledDate: string;
}

interface BookedCustomer {
  id: string;
  fullName: string;
  houseNumber: string;
  whatsappNumber: string;
  serviceDayLabel: string;
  awaitingDays: number;
  paymentLinkSentAt: string | null;
  paymentLinkExpired: boolean;
}

interface DashboardData {
  activeCustomers: { total: number; monthly: number; annual: number };
  onceOffJobsThisMonth: number;
  revenueThisMonth: {
    subscriber: number;
    onceOff: number;
    total: number;
    byMethod: { payfast: number; eft: number; cash: number };
  };
  failedOrOverdue: FailedOrOverdue[];
  pendingReviewCount: number;
  cancellationsThisMonth: number;
  completion: { done: number; scheduled: number };
  unwelcomedCustomers: UnwelcomedCustomer[];
  skippedVisits: SkippedVisit[];
  overdueCount: number;
  bookedCount: number;
  toBeScheduled: ToBeScheduledItem[];
  paymentsDue: PaymentsDueData;
  issues: { urgentOpen: number; flagged: number };
  bookedCustomers: BookedCustomer[];
  paymentFailed: PaymentFailedItem[];
  heldPayments: HeldPaymentItem[];
  payfastActions: PayfastActionItem[];
}

interface MessageCentreCustomer {
  id: string;
  fullName: string;
  houseNumber: string;
  whatsappNumber: string;
  lastContactedAt: string | null;
}

function formatRand(amount: number): string {
  return `R${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function recordContact(signupId: string) {
  fetch("/api/owner/customers/contact", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ signupId }),
  }).catch(() => {});
}

function formatLastContacted(iso: string | null): string {
  if (!iso) return "Never contacted";
  return `Last contacted ${new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
}

export default function OwnerPage() {
  const [authState, setAuthState] = useState<AuthState>("checking");
  const [password, setPassword] = useState("");
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loggingIn, setLoggingIn] = useState(false);
  const [tab, setTab] = useState<OwnerTab>("dashboard");
  const [liveOverdue, setLiveOverdue] = useState<number | null>(null);
  const [data, setData] = useState<DashboardData | null>(null);
  const [viewingCustomerId, setViewingCustomerId] = useState<string | null>(null);

  const [customers, setCustomers] = useState<CustomerRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const [shownGroups, setShownGroups] = useState<CustomerGroup[]>(DEFAULT_GROUPS);
  const [showAddForm, setShowAddForm] = useState(false);
  const [showAddBooking, setShowAddBooking] = useState(false);
  const [addForm, setAddForm] = useState<CustomerFormState>(EMPTY_FORM);
  const [addError, setAddError] = useState<string | null>(null);
  const [addSubmitting, setAddSubmitting] = useState(false);

  const [messages, setMessages] = useState<MessageCentreCustomer[] | null>(null);
  const handleUnauthorized = useCallback(() => setAuthState("unauthenticated"), []);

  const loadDashboard = useCallback(async () => {
    const res = await fetch("/api/owner/dashboard", { cache: "no-store" });
    if (res.status === 401) {
      setAuthState("unauthenticated");
      return;
    }
    setData(await res.json());
    setAuthState("authenticated");
  }, []);

  const loadCustomers = useCallback(async () => {
    const res = await fetch("/api/owner/customers/list", { cache: "no-store" });
    if (res.status === 401) {
      setAuthState("unauthenticated");
      return;
    }
    const json = await res.json();
    setCustomers(json.customers);
  }, []);

  const loadMessages = useCallback(async () => {
    const res = await fetch("/api/owner/messages", { cache: "no-store" });
    if (res.status === 401) {
      setAuthState("unauthenticated");
      return;
    }
    const json = await res.json();
    setMessages(json.customers);
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  // The lists are read fresh on every switch to the Dashboard or Customers tab, and whenever the page comes back into
  // view - a phone keeps this tab open for days, and without this a booking made on the website (or on another screen)
  // never appeared until a full reload.
  const lastRefresh = useRef(0);
  useEffect(() => {
    if (authState !== "authenticated") return;
    if (tab === "dashboard") loadDashboard();
    if (tab === "customers") loadCustomers();
    lastRefresh.current = Date.now();
  }, [authState, tab, loadDashboard, loadCustomers]);

  useEffect(() => {
    function refreshIfBack() {
      if (document.visibilityState !== "visible" || authState !== "authenticated") return;
      // Coming back fires both events - one refresh is enough.
      if (Date.now() - lastRefresh.current < 5000) return;
      lastRefresh.current = Date.now();
      loadDashboard();
      if (tab === "customers") loadCustomers();
    }
    document.addEventListener("visibilitychange", refreshIfBack);
    window.addEventListener("focus", refreshIfBack);
    return () => {
      document.removeEventListener("visibilitychange", refreshIfBack);
      window.removeEventListener("focus", refreshIfBack);
    };
  }, [authState, tab, loadDashboard, loadCustomers]);

  useEffect(() => {
    if (authState === "authenticated" && tab === "messages") loadMessages();
  }, [authState, tab, loadMessages]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoggingIn(true);
    setLoginError(null);
    const res = await fetch("/api/owner/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    setLoggingIn(false);
    if (!res.ok) {
      setLoginError("Incorrect password");
      return;
    }
    setPassword("");
    await loadDashboard();
  }

  async function handleLogout() {
    await fetch("/api/owner/logout", { method: "POST" });
    setAuthState("unauthenticated");
    setData(null);
    setCustomers(null);
  }

  async function handleWelcome(c: UnwelcomedCustomer) {
    await fetch("/api/owner/welcome", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signupId: c.id }),
    });
    recordContact(c.id);
    setData((prev) =>
      prev ? { ...prev, unwelcomedCustomers: prev.unwelcomedCustomers.filter((u) => u.id !== c.id) } : prev
    );
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (addForm.phase === "") {
      setAddError("Choose the customer's phase.");
      return;
    }
    if (addForm.paymentState === "") {
      setAddError("Choose whether they have already paid or are awaiting payment.");
      return;
    }
    setAddSubmitting(true);
    setAddError(null);
    const res = await fetch("/api/owner/customers/create", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(formToPayload(addForm)),
    });
    setAddSubmitting(false);
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      setAddError(json.error ?? "Couldn't add that customer.");
      return;
    }
    setAddForm(EMPTY_FORM);
    setShowAddForm(false);
    await loadCustomers();
  }

  async function archiveOrRestore(kind: "archive" | "restore", c: { id: string; fullName: string }) {
    if (
      kind === "archive" &&
      !window.confirm(
        `Archive ${c.fullName}? They come off the schedule and out of the active list. Nothing is deleted, and you can restore them any time.`
      )
    )
      return;
    const res = await fetch(`/api/owner/customers/${kind}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signupId: c.id }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => ({}));
      window.alert(json.error ?? `Couldn't ${kind} ${c.fullName}.`);
      return;
    }
    await Promise.all([loadDashboard(), loadCustomers()]);
  }

  function refreshAfterProfileChange() {
    loadCustomers();
    loadDashboard();
    if (tab === "messages") loadMessages();
  }

  const filteredCustomers = useMemo(() => {
    if (!customers) return [];
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.fullName.toLowerCase().includes(q) ||
        c.houseNumber.toLowerCase().includes(q) ||
        c.whatsappNumber.includes(q)
    );
  }, [customers, search]);
  const grouped = useMemo(() => {
    const g: Record<CustomerGroup, CustomerRow[]> = {
      subscribed: [],
      awaiting: [],
      overdue: [],
      cancelled: [],
      checkout: [],
      archived: [],
    };
    for (const c of filteredCustomers) g[customerGroup(c)].push(c);
    return g;
  }, [filteredCustomers]);
  const archivedCustomers = grouped.archived;
  const checkoutCustomers = grouped.checkout;
  const visibleGroups = MAIN_GROUPS.filter((g) => shownGroups.includes(g));
  const visibleCount = visibleGroups.reduce((n, g) => n + grouped[g].length, 0);

  function toggleGroup(g: CustomerGroup) {
    setShownGroups((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]));
  }

  if (authState === "checking") {
    return <main className="flex min-h-dvh items-center justify-center bg-brand-50" />;
  }

  if (authState === "unauthenticated") {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-brand-50 px-6">
        <div className="w-full max-w-xs rounded-2xl bg-white p-6 shadow-sm ring-1 ring-brand-100">
          <h1 className="text-center text-lg font-bold text-brand-900">OGP Owner Dashboard</h1>
          <p className="mt-1 text-center text-sm text-brand-600">Enter the owner password</p>
          <form onSubmit={handleLogin} className="mt-5 flex flex-col gap-3">
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoFocus
              autoComplete="current-password"
              className="rounded-xl border border-brand-200 px-4 py-3 text-base text-brand-900 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
            {loginError && <p className="text-sm text-red-600">{loginError}</p>}
            <button
              type="submit"
              disabled={loggingIn || !password}
              className="w-full rounded-xl bg-brand-600 px-4 py-3 text-base font-semibold text-white disabled:opacity-60"
            >
              {loggingIn ? "Checking..." : "Log in"}
            </button>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 pb-10 pt-6">
      {viewingCustomerId && (
        <CustomerProfile
          id={viewingCustomerId}
          onClose={() => setViewingCustomerId(null)}
          onChanged={refreshAfterProfileChange}
        />
      )}

      {showAddBooking && (
        <AddBookingModal
          onClose={() => setShowAddBooking(false)}
          onSaved={refreshAfterProfileChange}
          onOpenCustomer={(id) => setViewingCustomerId(id)}
          onUnauthorized={handleUnauthorized}
        />
      )}

      <header className="flex items-center justify-between">
        <h1 className="text-lg font-bold text-brand-900">OGP Owner Dashboard</h1>
        <button onClick={handleLogout} className="text-xs font-medium text-brand-500 underline">
          Log out
        </button>
      </header>

      {data && (
        <BillingAlerts
          held={data.heldPayments}
          actions={data.payfastActions}
          onChanged={refreshAfterProfileChange}
          onView={setViewingCustomerId}
        />
      )}

      <div className="grid grid-cols-4 gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-brand-100">
        {(
          [
            ["dashboard", "Dashboard"],
            ["customers", "Customers"],
            ["schedule", "Schedule"],
            ["subscriptions", "Subscriptions"],
            ["messages", "Messages"],
            ["reviews", `Reviews${data && data.pendingReviewCount > 0 ? ` (${data.pendingReviewCount})` : ""}`],
            ["issues", `Issues${data && data.issues.urgentOpen + data.issues.flagged > 0 ? ` (${data.issues.urgentOpen + data.issues.flagged})` : ""}`],
          ] as [OwnerTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`rounded-lg py-2 text-xs font-semibold ${tab === id ? "bg-brand-600 text-white" : "text-brand-700"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "schedule" && <ScheduleTab />}
      {tab === "subscriptions" && <SubscriptionsTab />}
      {tab === "reviews" && <ReviewsTab onChanged={loadDashboard} />}
      {tab === "issues" && <IssuesTab onChanged={loadDashboard} onUnauthorized={handleUnauthorized} />}

      {tab === "dashboard" && data && (
        <>
          <ToBeScheduledPanel items={data.toBeScheduled} onChanged={loadDashboard} onView={setViewingCustomerId} />
          <PaymentsDuePanel data={data.paymentsDue} onChanged={loadDashboard} onView={setViewingCustomerId} />
          <PaymentFailedPanel rows={data.paymentFailed} onChanged={loadDashboard} onView={setViewingCustomerId} />
          <ReconciliationPanel onChanged={refreshAfterProfileChange} onView={setViewingCustomerId} />

          <button onClick={() => setTab("issues")} className="text-left">
            <CountCard
              count={data.issues.urgentOpen}
              title="Urgent issues"
              waiting={`Urgent maintenance issues not resolved yet${data.issues.flagged > 0 ? `, and ${data.issues.flagged} flagged for your review` : ""}. Tap to open Issues.`}
              clear={data.issues.flagged > 0 ? `No urgent issues, but ${data.issues.flagged} flagged for your review. Tap to open Issues.` : "No urgent maintenance issues are open."}
            />
          </button>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <p className="text-xs font-medium text-brand-500">Active subscribers</p>
              <p className="mt-1 text-2xl font-bold text-brand-900">{data.activeCustomers.total}</p>
              <p className="mt-0.5 text-xs text-brand-600">
                {data.activeCustomers.monthly} monthly · {data.activeCustomers.annual} annual
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <p className="text-xs font-medium text-brand-500">Once-off jobs</p>
              <p className="mt-1 text-2xl font-bold text-brand-900">{data.onceOffJobsThisMonth}</p>
              <p className="mt-0.5 text-xs text-brand-600">this month</p>
            </div>
          </div>

          <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
            <p className="text-xs font-medium text-brand-500">Booked, awaiting payment</p>
            <p className="mt-1 text-2xl font-bold text-brand-900">{data.bookedCount}</p>
            {data.bookedCustomers.some((c) => c.awaitingDays > AWAITING_PAYMENT_FLAG_DAYS) && (
              <p className="mt-0.5 text-xs font-semibold text-amber-800">
                {data.bookedCustomers.filter((c) => c.awaitingDays > AWAITING_PAYMENT_FLAG_DAYS).length} waiting over{" "}
                {AWAITING_PAYMENT_FLAG_DAYS} days - chase or archive
              </p>
            )}
          </div>

          {(() => {
            const overdue = liveOverdue ?? data.overdueCount;
            return (
              <div
                className={`rounded-2xl p-4 shadow-sm ring-1 ${overdue > 0 ? "bg-red-50 ring-red-200" : "bg-white ring-brand-100"}`}
              >
                <p className="text-xs font-medium text-brand-500">Overdue clients</p>
                <p className="mt-1 text-2xl font-bold text-brand-900">{overdue}</p>
                <p className="mt-0.5 text-xs text-brand-600">
                  {overdue === 0
                    ? "Nobody is past their next service date."
                    : "past their next service date - flagged in the list below"}
                </p>
              </div>
            );
          })()}

          <ServiceStatus onOverdueCount={setLiveOverdue} />

          <div className="rounded-2xl bg-brand-600 p-4 shadow-sm">
            <p className="text-xs font-medium text-brand-100">Money in this month</p>
            <p className="mt-1 text-2xl font-bold text-white">{formatRand(data.revenueThisMonth.total)}</p>
            <p className="mt-0.5 text-xs text-brand-100">
              {formatRand(data.revenueThisMonth.subscriber)} subscribers · {formatRand(data.revenueThisMonth.onceOff)}{" "}
              once-off
            </p>
            <p className="mt-1 text-xs text-brand-100">
              {formatRand(data.revenueThisMonth.byMethod.payfast)} card ·{" "}
              {formatRand(data.revenueThisMonth.byMethod.eft)} EFT · {formatRand(data.revenueThisMonth.byMethod.cash)}{" "}
              cash
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <p className="text-xs font-medium text-brand-500">Completion rate</p>
              <p className="mt-1 text-2xl font-bold text-brand-900">
                {data.completion.scheduled === 0 ? "-" : `${Math.round((data.completion.done / data.completion.scheduled) * 100)}%`}
              </p>
              <p className="mt-0.5 text-xs text-brand-600">
                {data.completion.done} / {data.completion.scheduled} visits this month
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <p className="text-xs font-medium text-brand-500">Cancellations</p>
              <p className="mt-1 text-2xl font-bold text-brand-900">{data.cancellationsThisMonth}</p>
              <p className="mt-0.5 text-xs text-brand-600">this month</p>
            </div>
          </div>

          <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
            <h2 className="text-sm font-semibold text-brand-900">Unpaid this month</h2>
            {data.failedOrOverdue.length === 0 ? (
              <p className="mt-3 text-sm text-brand-500">None right now.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {data.failedOrOverdue.map((c) => (
                  <li key={c.id} className="border-t border-brand-50 pt-3 first:border-0 first:pt-0">
                    <div className="flex items-center justify-between">
                      <button onClick={() => setViewingCustomerId(c.id)} className="min-w-0 text-left">
                        <p className="font-semibold text-brand-900 underline">{c.fullName}</p>
                        <p className="text-sm text-brand-700">House {c.houseNumber}</p>
                      </button>
                      <span className="ml-3 shrink-0 rounded-lg bg-red-50 px-3 py-2 text-xs font-semibold text-red-700">
                        {c.status === "failed"
                          ? "Failed"
                          : c.status === "unpaid"
                            ? "No payment recorded"
                            : `${c.daysLate} day${c.daysLate === 1 ? "" : "s"} overdue`}
                      </span>
                    </div>
                    <a
                      href={buildWhatsAppChatLink(c.whatsappNumber)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => recordContact(c.id)}
                      className="text-sm text-brand-500 underline"
                    >
                      {c.whatsappNumber}
                    </a>
                    <a
                      href={buildChaseLink(c.fullName, c.whatsappNumber)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => recordContact(c.id)}
                      className="mt-2 block rounded-lg border-2 border-brand-500 px-4 py-2 text-center text-sm font-semibold text-brand-700"
                    >
                      Chase on WhatsApp
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
            <h2 className="text-sm font-semibold text-brand-900">Booked - awaiting payment</h2>
            {data.bookedCustomers.length === 0 ? (
              <p className="mt-3 text-sm text-brand-500">No one's waiting to pay.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {data.bookedCustomers.map((c) => (
                  <li key={c.id} className="border-t border-brand-50 pt-3 first:border-0 first:pt-0">
                    <div className="flex items-center justify-between">
                    <button onClick={() => setViewingCustomerId(c.id)} className="min-w-0 text-left">
                      <p className="font-semibold text-brand-900 underline">{c.fullName}</p>
                      <p className="text-sm text-brand-700">House {c.houseNumber}</p>
                      <a
                        href={buildWhatsAppChatLink(c.whatsappNumber)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          e.stopPropagation();
                          recordContact(c.id);
                        }}
                        className="text-sm text-brand-500 underline"
                      >
                        {c.whatsappNumber}
                      </a>
                      <p className="mt-0.5 text-xs text-brand-500">Service day: {c.serviceDayLabel}</p>
                    </button>
                    <div className="ml-3 flex shrink-0 flex-col items-end gap-1.5">
                      <span className="rounded-lg bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700">
                        {c.paymentLinkExpired ? "Link expired" : c.paymentLinkSentAt ? "Link sent" : "Not sent yet"}
                      </span>
                      {c.awaitingDays > AWAITING_PAYMENT_FLAG_DAYS && (
                        <>
                          <span className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-800">
                            Waiting {c.awaitingDays} days
                          </span>
                          <button
                            onClick={() => archiveOrRestore("archive", c)}
                            className="text-xs font-semibold text-brand-600 underline"
                          >
                            Archive
                          </button>
                        </>
                      )}
                    </div>
                    </div>
                    <PaymentLinkActions signupId={c.id} onSent={loadDashboard} heading="Send payment link now" />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
            <h2 className="text-sm font-semibold text-brand-900">Welcome new customers</h2>
            {data.unwelcomedCustomers.length === 0 ? (
              <p className="mt-3 text-sm text-brand-500">Everyone's been welcomed.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {data.unwelcomedCustomers.map((c) => (
                  <li key={c.id} className="border-t border-brand-50 pt-3 first:border-0 first:pt-0">
                    <div className="flex items-center justify-between">
                      <button onClick={() => setViewingCustomerId(c.id)} className="min-w-0 text-left">
                        <p className="font-semibold text-brand-900 underline">{c.fullName}</p>
                        <p className="text-sm text-brand-700">House {c.houseNumber}</p>
                      </button>
                      <a
                        href={buildWelcomeLink(c.fullName, c.whatsappNumber, c.serviceDayLabel, c.trackingUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleWelcome(c)}
                        className="ml-3 shrink-0 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white"
                      >
                        Welcome
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
            <h2 className="text-sm font-semibold text-brand-900">Missed visits this month</h2>
            {data.skippedVisits.length === 0 ? (
              <p className="mt-3 text-sm text-brand-500">None this month.</p>
            ) : (
              <ul className="mt-3 flex flex-col gap-3">
                {data.skippedVisits.map((v) => (
                  <li key={v.id} className="flex items-center justify-between border-t border-brand-50 pt-3 first:border-0 first:pt-0">
                    <button onClick={() => setViewingCustomerId(v.signupId)} className="min-w-0 text-left">
                      <p className="font-semibold text-brand-900 underline">{v.fullName}</p>
                      <p className="text-sm text-brand-700">House {v.houseNumber}</p>
                      <p className="text-xs text-brand-500">
                        {formatShortDate(v.originalDate)} → moved to {formatShortDate(v.rescheduledDate)}
                      </p>
                    </button>
                    <span className="ml-3 shrink-0 rounded-lg bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700">
                      {SKIP_REASON_LABELS[v.reason]}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {tab === "customers" && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => setShowAddBooking(true)}
              className="rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white"
            >
              + Add booking
            </button>
            <button
              onClick={() => setShowAddForm((v) => !v)}
              className="rounded-xl border-2 border-brand-300 bg-white px-4 py-3 text-sm font-semibold text-brand-700"
            >
              {showAddForm ? "Cancel" : "+ Add customer"}
            </button>
          </div>

          {showAddForm && (
            <form onSubmit={handleCreate} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <CustomerFields form={addForm} onChange={(patch) => setAddForm((f) => ({ ...f, ...patch }))} askPaymentState />
              {addError && <p className="mt-2 text-sm text-red-600">{addError}</p>}
              <button
                type="submit"
                disabled={addSubmitting}
                className="mt-3 w-full rounded-xl bg-brand-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-60"
              >
                {addSubmitting ? "Adding..." : "Add customer"}
              </button>
            </form>
          )}

          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, house or number"
            className="rounded-xl border border-brand-200 px-4 py-3 text-sm text-brand-900 outline-none focus:border-brand-500"
          />

          {!customers ? (
            <p className="mt-4 text-center text-sm text-brand-500">Loading...</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {MAIN_GROUPS.map((g) => {
                  const on = shownGroups.includes(g);
                  return (
                    <button
                      key={g}
                      onClick={() => toggleGroup(g)}
                      aria-pressed={on}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${
                        on ? "bg-brand-600 text-white ring-brand-600" : "bg-white text-brand-700 ring-brand-200"
                      }`}
                    >
                      {GROUP_LABELS[g]} ({grouped[g].length})
                    </button>
                  );
                })}
              </div>

              {visibleGroups.length === 0 ? (
                <p className="mt-2 text-center text-sm text-brand-500">Pick a group above to see customers.</p>
              ) : visibleCount === 0 ? (
                <p className="mt-2 text-center text-sm text-brand-500">No customers found.</p>
              ) : (
                visibleGroups.map((g) =>
                  grouped[g].length === 0 ? null : (
                    <section key={g} className="flex flex-col gap-3">
                      <h2 className="text-sm font-semibold text-brand-900">
                        {GROUP_LABELS[g]} ({grouped[g].length})
                      </h2>
                      <ul className="flex flex-col gap-3">
                        {grouped[g].map((c) => (
                          <li key={c.id} className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
                            <button
                              onClick={() => setViewingCustomerId(c.id)}
                              className="flex w-full items-center justify-between text-left"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold text-brand-900">{c.fullName}</p>
                                <p className="text-sm text-brand-700">
                                  House {c.houseNumber} <span className="text-brand-400">· {PLAN_LABELS[c.plan]}</span>
                                </p>
                              </div>
                              <div className="ml-3 flex shrink-0 flex-col items-end gap-1">
                                <span className="rounded-lg bg-brand-50 px-2 py-1 text-xs font-semibold text-brand-700">
                                  {c.pausedAt ? "Paused" : GROUP_LABELS[g]}
                                </span>
                                <span className="text-xs text-brand-400">{PAYMENT_METHOD_LABELS[c.paymentMethod]}</span>
                                {c.awaitingPaymentDays !== null && c.awaitingPaymentDays > AWAITING_PAYMENT_FLAG_DAYS && (
                                  <span className="rounded-lg bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800">
                                    Waiting {c.awaitingPaymentDays} days
                                  </span>
                                )}
                              </div>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )
                )
              )}
            </>
          )}

          {checkoutCustomers.length > 0 && (
            <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <button
                onClick={() => setShowCheckout((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <div>
                  <h2 className="text-sm font-semibold text-brand-900">
                    {GROUP_LABELS.checkout} ({checkoutCustomers.length})
                  </h2>
                  <p className="text-xs text-brand-500">Started a card checkout and never finished. Not on the schedule.</p>
                </div>
                <span className="text-xs font-medium text-brand-500">{showCheckout ? "Hide" : "Show"}</span>
              </button>
              {showCheckout && (
                <ul className="mt-3 flex flex-col gap-3">
                  {checkoutCustomers.map((c) => (
                    <li
                      key={c.id}
                      className="flex items-center justify-between border-t border-brand-50 pt-3 first:border-0 first:pt-0"
                    >
                      <button onClick={() => setViewingCustomerId(c.id)} className="min-w-0 text-left">
                        <p className="font-semibold text-brand-900">{c.fullName}</p>
                        <p className="text-sm text-brand-700">
                          House {c.houseNumber} <span className="text-brand-400">· {PLAN_LABELS[c.plan]}</span>
                        </p>
                      </button>
                      <button
                        onClick={() => archiveOrRestore("archive", c)}
                        className="ml-3 shrink-0 rounded-lg border-2 border-brand-300 px-3 py-2 text-xs font-semibold text-brand-700"
                      >
                        Archive
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {archivedCustomers.length > 0 && (
            <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
              <button
                onClick={() => setShowArchived((v) => !v)}
                className="flex w-full items-center justify-between text-left"
              >
                <h2 className="text-sm font-semibold text-brand-900">Archived ({archivedCustomers.length})</h2>
                <span className="text-xs font-medium text-brand-500">{showArchived ? "Hide" : "Show"}</span>
              </button>
              {showArchived && (
                <ul className="mt-3 flex flex-col gap-3">
                  {archivedCustomers.map((c) => (
                    <li
                      key={c.id}
                      className="flex items-center justify-between border-t border-brand-50 pt-3 first:border-0 first:pt-0"
                    >
                      <button onClick={() => setViewingCustomerId(c.id)} className="min-w-0 text-left">
                        <p className="font-semibold text-brand-900">{c.fullName}</p>
                        <p className="text-sm text-brand-700">
                          House {c.houseNumber} <span className="text-brand-400">· {PLAN_LABELS[c.plan]}</span>
                        </p>
                      </button>
                      <button
                        onClick={() => archiveOrRestore("restore", c)}
                        className="ml-3 shrink-0 rounded-lg border-2 border-brand-300 px-3 py-2 text-xs font-semibold text-brand-700"
                      >
                        Restore
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}

      {tab === "messages" && (
        <section className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-brand-100">
          <h2 className="text-sm font-semibold text-brand-900">Message centre</h2>
          {messages === null ? (
            <p className="mt-3 text-sm text-brand-500">Loading...</p>
          ) : messages.length === 0 ? (
            <p className="mt-3 text-sm text-brand-500">No customers yet.</p>
          ) : (
            <ul className="mt-3 flex flex-col gap-3">
              {messages.map((c) => (
                <li key={c.id} className="flex items-center justify-between border-t border-brand-50 pt-3 first:border-0 first:pt-0">
                  <button onClick={() => setViewingCustomerId(c.id)} className="min-w-0 text-left">
                    <p className="font-semibold text-brand-900 underline">{c.fullName}</p>
                    <p className="text-sm text-brand-700">House {c.houseNumber}</p>
                    <p className="text-xs text-brand-400">{formatLastContacted(c.lastContactedAt)}</p>
                  </button>
                  <a
                    href={buildWhatsAppChatLink(c.whatsappNumber)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      recordContact(c.id);
                      setMessages((prev) =>
                        prev
                          ? prev.map((m) => (m.id === c.id ? { ...m, lastContactedAt: new Date().toISOString() } : m))
                          : prev
                      );
                    }}
                    className="ml-3 shrink-0 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white"
                  >
                    WhatsApp
                  </a>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  );
}
