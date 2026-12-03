import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { billingBlockReason, decideItn, isBillable, type BillingState } from "../lib/billing-guard";
import { cancelCustomer, pauseCustomer, stopBilling, type ControlledCustomer, type ControlStore } from "../lib/subscription-control";
import { apiSignature, parseRemoteStatus, type ApiResult, type FetchResult, type SubscriptionApi } from "../lib/payfast-api";
import { reconcile, type ReconLocal } from "../lib/reconcile";
import { buildBillingMessage } from "../lib/booking-messages";

const active: BillingState = { status: "active", paused: false, resumeRequested: false, pendingAction: null };
const cancelled: BillingState = { ...active, status: "cancelled" };
const paused: BillingState = { ...active, paused: true };
const archived: BillingState = { ...active, status: "archived" };
const resumed: BillingState = { ...active, paused: true, resumeRequested: true };

// ---- The billing guard -------------------------------------------------------------------------------------------

test("a cancelled customer is not billable", () => {
  assert.equal(isBillable(cancelled), false);
  assert.match(billingBlockReason(cancelled)!, /cancelled/);
});

test("a paused customer is not billable", () => {
  assert.equal(isBillable(paused), false);
  assert.match(billingBlockReason(paused)!, /paused/);
});

test("an archived customer is not billable", () => {
  assert.equal(isBillable(archived), false);
  assert.match(billingBlockReason(archived)!, /archived/);
});

test("a cancel or pause still waiting on PayFast blocks billing", () => {
  assert.equal(isBillable({ ...active, pendingAction: "cancel" }), false);
  assert.equal(isBillable({ ...active, pendingAction: "pause" }), false);
});

test("active, booked, and resumed-awaiting-payment customers can be billed", () => {
  assert.equal(isBillable(active), true);
  assert.equal(isBillable({ ...active, status: "booked" }), true);
  assert.equal(isBillable(resumed), true);
});

// ---- PayFast notifications ---------------------------------------------------------------------------------------

test("money for a cancelled customer is held, never reactivates them", () => {
  assert.equal(decideItn(cancelled, "COMPLETE", null), "hold_unexpected");
  assert.equal(decideItn(cancelled, "COMPLETE", "once_off"), "hold_unexpected");
  assert.equal(decideItn(cancelled, "COMPLETE", "restart"), "hold_unexpected");
});

test("money for a paused customer is held, never reactivates them", () => {
  assert.equal(decideItn(paused, "COMPLETE", null), "hold_unexpected");
  assert.equal(decideItn(paused, "COMPLETE", "once_off"), "hold_unexpected");
});

test("money for an archived customer is held, never reactivates them", () => {
  assert.equal(decideItn(archived, "COMPLETE", null), "hold_unexpected");
});

test("a resumed customer is reactivated only by their new subscription", () => {
  assert.equal(decideItn(resumed, "COMPLETE", "restart"), "activate_restart");
  assert.equal(decideItn(resumed, "COMPLETE", null), "hold_unexpected");
});

test("a failed debit on an active customer marks Payment failed", () => {
  assert.equal(decideItn(active, "FAILED", null), "mark_failed");
});

test("a failed debit never touches cancelled, paused or archived customers", () => {
  assert.equal(decideItn(cancelled, "FAILED", null), "ignore");
  assert.equal(decideItn(paused, "FAILED", null), "ignore");
  assert.equal(decideItn(archived, "FAILED", null), "ignore");
});

test("normal payments behave as before", () => {
  assert.equal(decideItn(active, "COMPLETE", null), "activate");
  assert.equal(decideItn({ ...active, status: "booked" }, "COMPLETE", null), "activate");
  assert.equal(decideItn({ ...active, status: "pending" }, "COMPLETE", null), "activate");
  assert.equal(decideItn({ ...active, status: "pending" }, "FAILED", null), "fail_pending");
  assert.equal(decideItn(active, "PENDING", null), "ignore");
  assert.equal(decideItn(active, "CANCELLED", null), "cancel");
  assert.equal(decideItn(active, "SOMETHING_NEW", null), "ignore");
});

test("a one-off payment settles Payment failed", () => {
  assert.equal(decideItn(active, "COMPLETE", "once_off"), "settle_once_off");
});

// ---- Cancel and pause go through PayFast first -------------------------------------------------------------------

function fakes(customer: ControlledCustomer, api: { cancel?: ApiResult; fetch?: FetchResult }) {
  const calls: string[] = [];
  const store: ControlStore = {
    async get() {
      return customer;
    },
    async markCancelled(_id, stopped) {
      calls.push(`markCancelled(${stopped})`);
    },
    async markPaused(_id, stopped) {
      calls.push(`markPaused(${stopped})`);
    },
    async flagFailed(_id, action, error) {
      calls.push(`flagFailed(${action}: ${error})`);
    },
  };
  const payfast: SubscriptionApi = {
    async cancel(token) {
      calls.push(`payfast.cancel(${token})`);
      return api.cancel ?? { ok: true };
    },
    async fetch(token) {
      calls.push(`payfast.fetch(${token})`);
      return api.fetch ?? { ok: true, status: "active", statusText: "Active" };
    },
  };
  return { calls, deps: { store, api: payfast } };
}

const subscriber: ControlledCustomer = { id: "c1", ...active, token: "tok-1", subscriptionEnded: false };

test("cancel: PayFast is cancelled first, then the customer is marked cancelled", async () => {
  const { calls, deps } = fakes(subscriber, {});
  const r = await cancelCustomer("c1", deps);
  assert.deepEqual(r, { ok: true, payfast: "cancelled" });
  assert.deepEqual(calls, ["payfast.cancel(tok-1)", "markCancelled(true)"]);
});

test("cancel: if PayFast fails, the customer is NOT marked cancelled - flagged with PayFast's error", async () => {
  const { calls, deps } = fakes(subscriber, {
    cancel: { ok: false, error: "PayFast: Merchant authorization failed (HTTP 401)" },
    fetch: { ok: true, status: "active", statusText: "Active" },
  });
  const r = await cancelCustomer("c1", deps);
  assert.equal(r.ok, false);
  assert.ok(!r.ok && r.flagged && /Merchant authorization failed/.test(r.error));
  assert.ok(!calls.some((c) => c.startsWith("markCancelled")), "must not be marked cancelled");
  assert.ok(calls.some((c) => c.startsWith("flagFailed(cancel")), "must be flagged");
});

test("cancel: a network failure also leaves the customer flagged, not cancelled", async () => {
  const { calls, deps } = fakes(subscriber, {
    cancel: { ok: false, error: "Could not reach PayFast: fetch failed" },
    fetch: { ok: false, error: "Could not reach PayFast: fetch failed" },
  });
  const r = await cancelCustomer("c1", deps);
  assert.equal(r.ok, false);
  assert.ok(!calls.some((c) => c.startsWith("markCancelled")));
});

test("cancel: already cancelled at PayFast (e.g. in their dashboard) counts as confirmed", async () => {
  const { calls, deps } = fakes(subscriber, {
    cancel: { ok: false, error: "PayFast: Subscription is already cancelled (HTTP 400)" },
    fetch: { ok: true, status: "cancelled", statusText: "Cancelled" },
  });
  const r = await cancelCustomer("c1", deps);
  assert.deepEqual(r, { ok: true, payfast: "already_cancelled" });
  assert.equal(calls.at(-1), "markCancelled(true)");
});

test("cancel: EFT/cash or never-subscribed customers are cancelled locally with no PayFast call", async () => {
  const { calls, deps } = fakes({ ...subscriber, token: null }, {});
  const r = await cancelCustomer("c1", deps);
  assert.deepEqual(r, { ok: true, payfast: "nothing_to_cancel" });
  assert.deepEqual(calls, ["markCancelled(false)"]);
});

test("cancel: a customer cancelled here before this fix, with a live token, is cancelled at PayFast now", async () => {
  const { calls, deps } = fakes({ ...subscriber, status: "cancelled" }, {});
  await cancelCustomer("c1", deps);
  assert.deepEqual(calls, ["payfast.cancel(tok-1)", "markCancelled(true)"]);
});

test("cancel: cancelled here and already ended at PayFast - nothing to do", async () => {
  const { calls, deps } = fakes({ ...subscriber, status: "cancelled", subscriptionEnded: true }, {});
  await cancelCustomer("c1", deps);
  assert.deepEqual(calls, []);
});

test("pause: cancels the PayFast subscription first, then pauses", async () => {
  const { calls, deps } = fakes(subscriber, {});
  const r = await pauseCustomer("c1", deps);
  assert.equal(r.ok, true);
  assert.deepEqual(calls, ["payfast.cancel(tok-1)", "markPaused(true)"]);
});

test("pause: if PayFast fails, the customer is NOT paused - flagged with the error", async () => {
  const { calls, deps } = fakes(subscriber, { cancel: { ok: false, error: "PayFast returned HTTP 500" }, fetch: { ok: false, error: "x" } });
  const r = await pauseCustomer("c1", deps);
  assert.equal(r.ok, false);
  assert.ok(!calls.some((c) => c.startsWith("markPaused")));
  assert.ok(calls.some((c) => c.startsWith("flagFailed(pause")));
});

test("pause: only an active customer can be paused", async () => {
  const { calls, deps } = fakes({ ...subscriber, status: "booked" }, {});
  const r = await pauseCustomer("c1", deps);
  assert.equal(r.ok, false);
  assert.deepEqual(calls, []);
});

test("stop billing: a customer paused before this fix, still billed at PayFast, gets the subscription cancelled", async () => {
  const { calls, deps } = fakes({ ...subscriber, paused: true }, {});
  await stopBilling("c1", deps);
  assert.deepEqual(calls, ["payfast.cancel(tok-1)", "markPaused(true)"]);
});

// ---- Reconciliation ----------------------------------------------------------------------------------------------

const local = (over: Partial<ReconLocal>): ReconLocal => ({
  id: "c1",
  fullName: "Test",
  houseNumber: "1",
  phase: 1,
  plan: "monthly",
  paymentMethod: "payfast",
  ...active,
  token: "tok-1",
  subscriptionEnded: false,
  ...over,
});
const remoteActive: FetchResult = { ok: true, status: "active", statusText: "Active" };
const remoteCancelled: FetchResult = { ok: true, status: "cancelled", statusText: "Cancelled" };

test("reconcile: cancelled here but active at PayFast is flagged as still billing", () => {
  const f = reconcile(local({ status: "cancelled" }), remoteActive);
  assert.equal(f?.severity, "danger");
  assert.equal(f?.action, "cancel_at_payfast");
});

test("reconcile: paused here but active at PayFast is flagged as still billing", () => {
  assert.equal(reconcile(local({ paused: true }), remoteActive)?.action, "cancel_at_payfast");
});

test("reconcile: archived here but active at PayFast is flagged as still billing", () => {
  assert.equal(reconcile(local({ status: "archived" }), remoteActive)?.action, "cancel_at_payfast");
});

test("reconcile: matching states are not listed", () => {
  assert.equal(reconcile(local({}), remoteActive), null);
  assert.equal(reconcile(local({ status: "cancelled", subscriptionEnded: true }), remoteCancelled), null);
});

test("reconcile: active here but not billing at PayFast is flagged", () => {
  assert.equal(reconcile(local({}), remoteCancelled)?.action, "send_restart_link");
  assert.equal(reconcile(local({ token: null }), null)?.action, "send_restart_link");
});

test("reconcile: an unconfirmed cancel is always listed", () => {
  assert.equal(reconcile(local({ pendingAction: "cancel" }), remoteActive)?.action, "retry_payfast_action");
});

// ---- PayFast API details -----------------------------------------------------------------------------------------

test("API signature: fields + passphrase, sorted by name, URL-encoded, MD5", () => {
  const fields = { version: "v1", "merchant-id": "10000100", timestamp: "2026-12-03T10:00:00+02:00" };
  const expected = crypto
    .createHash("md5")
    .update("merchant-id=10000100&passphrase=my+pass&timestamp=2026-12-03T10%3A00%3A00%2B02%3A00&version=v1")
    .digest("hex");
  assert.equal(apiSignature(fields, "my pass"), expected);
});

test("fetch status: 1/Active, 0/Cancelled, Paused", () => {
  assert.equal(parseRemoteStatus({ data: { response: { status: 1, status_text: "ACTIVE" } } }).status, "active");
  assert.equal(parseRemoteStatus({ data: { response: { status: 0, status_text: "CANCELLED" } } }).status, "cancelled");
  assert.equal(parseRemoteStatus({ data: { response: { status: 2, status_text: "PAUSED" } } }).status, "paused");
  assert.equal(parseRemoteStatus({ data: { response: { status: 1 } } }).status, "active");
  assert.equal(parseRemoteStatus({}).status, "unknown");
});

test("the failed-payment message is your wording, word for word", () => {
  assert.equal(
    buildBillingMessage("failed_payment", "Thabo Mokoena", "https://yards.ogpservices.co.za/pay/abc"),
    "Hi Thabo, your yard service payment did not go through this month. Here is a link to pay it now: https://yards.ogpservices.co.za/pay/abc. Your normal monthly debit continues as usual."
  );
});
