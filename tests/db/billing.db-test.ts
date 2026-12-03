/**
 * Billing scenario against the real database schema, inside ONE transaction that is always rolled back - nothing is
 * kept. Runs the billing part of db/schema.sql inside the transaction too, so it works before the migration.
 * PayFast is a fake: this never talks to PayFast.
 *
 *   npm run test:db
 */
import pg from "pg";
import fs from "node:fs";
import crypto from "node:crypto";
import { NextRequest } from "next/server";
import assert from "node:assert/strict";
import type { ApiResult, FetchResult, SubscriptionApi } from "../../lib/payfast-api";

function fakeApi(cancel: ApiResult, fetch: FetchResult): SubscriptionApi {
  return { cancel: async () => cancel, fetch: async () => fetch };
}

async function main() {
  const url = (process.env.DATABASE_URL ?? process.env.POSTGRES_URL)!.replace(/([?&])sslmode=[^&]*/, "$1sslmode=no-verify");
  const client = new pg.Client({ connectionString: url, ssl: { rejectUnauthorized: false } });
  await client.connect();
  await client.query("begin");
  // Route every query the app makes through this one transaction.
  (pg.Pool.prototype as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => client.query(text, params);

  try {
    const schema = fs.readFileSync("db/schema.sql", "utf8").replace(/\r\n/g, "\n");
    const billingPart = schema.slice(schema.indexOf("-- Billing safety."));
    for (const statement of billingPart.split(";").map((x) => x.trim()).filter(Boolean)) await client.query(statement);

    const db = await import("../../lib/db");
    const { cancelCustomer, pauseCustomer, endOldSubscription } = await import("../../lib/subscription-control");
    const { GET: payRoute } = await import("../../app/api/pay/[token]/route");
    const { phpUrlEncode } = await import("../../lib/payfast");
    /** Opens a /pay link the way a customer's phone does, and checks PayFast would accept what comes back. */
    const openLink = async (token: string) => {
      const res = await payRoute(new NextRequest(`http://localhost:3000/api/pay/${token}`), { params: { token } });
      const json = (await res.json()) as { error?: string; actionUrl?: string; fields?: Record<string, string> };
      if (json.fields) {
        const keys = Object.keys(json.fields).filter((k) => k !== "signature");
        const expected = crypto
          .createHash("md5")
          .update(`${keys.map((k) => `${k}=${phpUrlEncode(json.fields![k])}`).join("&")}&passphrase=${phpUrlEncode(process.env.PAYFAST_PASSPHRASE!.trim())}`)
          .digest("hex");
        assert.equal(json.fields.signature, expected, "signature PayFast can verify");
        assert.match(json.actionUrl!, /^https:\/\/(www|sandbox)\.payfast\.co\.za\/eng\/process$/);
      }
      return { status: res.status, ...json };
    };
    const { decideItn, billingBlockReason } = await import("../../lib/billing-guard");
    const ok = (name: string) => console.log(`ok - ${name}`);

    // An active PayFast subscriber with a token.
    const make = async (n: string) => {
      const s = await db.createManualBooking({
        fullName: `Billing Test ${n}`, houseNumber: `T-${n}`, whatsappNumber: `07312390${n.padStart(2, "0")}`,
        phase: 2, option: "card", source: "other", notes: null,
      });
      await db.activateSignup(s.id, `tok-test-${n}`);
      return s.id;
    };

    // 1. A failed payment produces a Payment failed entry, keeping the first failure date.
    const a = await make("1");
    await db.markPaymentFailed(a, "PayFast reported the debit as failed (no reason given)");
    await client.query("update signups set payment_failed_first_at = now() - interval '3 days' where id = $1", [a]);
    await db.markPaymentFailed(a, null); // PayFast's retry fails too
    let failed = (await db.getPaymentFailedCustomers()).find((p) => p.id === a);
    assert.ok(failed, "failed payment is listed");
    assert.equal(failed!.daysSince, 3, "first failure date kept through the retry");
    assert.equal(failed!.amount, 200);
    assert.equal(failed!.phase, 2);
    assert.match(failed!.reason!, /failed/);
    assert.equal((await db.getSignup(a))!.payment_status, "active", "still active - never archived or cancelled");
    ok("a failed payment produces a Payment failed entry (first date kept, still active)");

    // 2. The one-off payment clears it.
    const req = await db.createPaymentRequest(a, "once_off");
    assert.ok(req && (await db.getPaymentRequestById(req.id))?.kind === "once_off");
    const action = decideItn(db.billingStateOf((await db.getSignup(a))!), "COMPLETE", "once_off");
    assert.equal(action, "settle_once_off");
    await db.clearPaymentFailed(a);
    await db.markPaymentRequestPaid(req!.id);
    failed = (await db.getPaymentFailedCustomers()).find((p) => p.id === a);
    assert.equal(failed, undefined);
    ok("a one-off payment clears Payment failed");

    // 3. Cancel: PayFast fails -> not cancelled, flagged. PayFast confirms -> cancelled.
    const b = await make("2");
    let r = await cancelCustomer(b, { store: db.controlStore, autoCancel: true, api: fakeApi({ ok: false, error: "PayFast returned HTTP 500" }, { ok: false, error: "x" }) });
    assert.equal(r.ok, false);
    let row = (await db.getSignup(b))!;
    assert.equal(row.payment_status, "active", "not cancelled while PayFast has not confirmed");
    assert.equal(row.payfast_action_pending, "cancel");
    assert.ok((await db.getPendingPayfastActions()).some((p) => p.id === b), "on the dashboard alert");
    assert.ok(billingBlockReason(db.billingStateOf(row)), "billing blocked while unconfirmed");
    r = await cancelCustomer(b, { store: db.controlStore, autoCancel: true, api: fakeApi({ ok: true }, { ok: true, status: "cancelled" }) });
    row = (await db.getSignup(b))!;
    assert.equal(row.payment_status, "cancelled");
    assert.ok(row.payfast_subscription_ended_at);
    assert.equal(row.payfast_action_pending, null);
    ok("cancel goes through PayFast; failure leaves them flagged, not cancelled");

    // 4. A cancelled customer is not billed: money that still arrives is held, they stay cancelled.
    assert.equal(decideItn(db.billingStateOf(row), "COMPLETE", null), "hold_unexpected");
    await db.holdPayment(b, 200, "pf-test-1", "cancelled");
    await db.holdPayment(b, 200, "pf-test-1", "cancelled"); // PayFast repeats the ITN
    let held = (await db.getUnresolvedHeldPayments()).filter((h) => h.signupId === b);
    assert.equal(held.length, 1, "held once, however often PayFast repeats");
    assert.equal((await db.getSignup(b))!.payment_status, "cancelled", "not reactivated");
    ok("a cancelled customer is not billed or reactivated; the payment is held for the owner");

    // 5. Restoring from the alert reactivates them and clears the alert.
    await db.resolveHeldPayment(held[0].id, "restored");
    held = (await db.getUnresolvedHeldPayments()).filter((h) => h.signupId === b);
    assert.equal(held.length, 0);
    assert.equal((await db.getSignup(b))!.payment_status, "active");
    ok("restore from the alert");

    // 6. Pause cancels at PayFast; a paused customer is not billed; resume puts them in To be scheduled, unpaid.
    const c = await make("3");
    r = await pauseCustomer(c, { store: db.controlStore, autoCancel: true, api: fakeApi({ ok: true }, { ok: true, status: "cancelled" }) });
    assert.equal(r.ok, true);
    row = (await db.getSignup(c))!;
    assert.ok(row.paused_at && row.payfast_subscription_ended_at);
    assert.equal(decideItn(db.billingStateOf(row), "COMPLETE", null), "hold_unexpected", "paused customer not billed");
    assert.ok(await db.requestResume(c));
    let queue = await db.getToBeScheduled();
    assert.ok(queue.find((q) => q.id === c)?.resumedUnpaid, "in To be scheduled, marked unpaid");
    assert.ok((await db.getBillingDetails(c))!.canRestart);
    await db.activateRestart(c, "tok-test-3b");
    row = (await db.getSignup(c))!;
    assert.equal(row.paused_at, null);
    assert.equal(row.resume_requested_at, null);
    assert.equal(row.payfast_subscription_token, "tok-test-3b");
    queue = await db.getToBeScheduled();
    assert.ok(!queue.find((q) => q.id === c)?.resumedUnpaid);
    ok("pause cancels at PayFast; resume is unpaid until the new subscription pays");

    // 7. An archived customer is not billed: no payment link, and money is held.
    const d = await db.createManualBooking({
      fullName: "Billing Test 4", houseNumber: "T-4", whatsappNumber: "0731239004", phase: 1, option: "service_day", source: "other", notes: null,
    });
    assert.ok(await db.archiveSignup(d.id));
    assert.equal(await db.generatePaymentLink(d.id), null, "no payment link for an archived customer");
    assert.equal(decideItn(db.billingStateOf((await db.getSignup(d.id))!), "COMPLETE", null), "hold_unexpected");
    ok("an archived customer is not billed");

    // 8. Reconciliation finds the customers to check.
    const candidates = await db.getReconciliationCandidates();
    assert.ok(candidates.some((x) => x.id === a) && candidates.some((x) => x.id === b));
    ok("reconciliation candidates");

    // 9. Fix 1: a customer has ONE payment link. Sending again re-sends the same link - the one already sent keeps working.
    const e = await db.createManualBooking({
      fullName: "Billing Test 5", houseNumber: "T-5", whatsappNumber: "0731239005", phase: 3, option: "card", source: "whatsapp", notes: null,
    });
    const first = await db.generatePaymentLink(e.id);
    const again = await db.generatePaymentLink(e.id);
    assert.ok(first && again);
    assert.equal(again!.token, first!.token, "same link re-sent, not a new one");
    let opened = await openLink(first!.token);
    assert.equal(opened.status, 200, `the first link still opens: ${opened.error ?? ""}`);
    assert.equal(opened.fields!.amount, "200.00");
    assert.equal(opened.fields!.subscription_type, "1");
    await client.query("update signups set payment_link_expires_at = now() - interval '1 minute' where id = $1", [e.id]);
    assert.equal((await openLink(first!.token)).status, 410, "an expired link says so");
    const replaced = await db.generatePaymentLink(e.id);
    assert.notEqual(replaced!.token, first!.token, "only an expired link is replaced");
    assert.equal((await openLink(replaced!.token)).status, 200);
    assert.equal((await openLink("00000000-0000-0000-0000-000000000000")).status, 404);
    ok("payment links: re-sending keeps the same link working; each link opens a signed PayFast checkout");

    // 10. One-off links: sending again re-sends the same one.
    const f1 = await make("6");
    await db.markPaymentFailed(f1, null);
    const o1 = await db.createPaymentRequest(f1, "once_off");
    const o2 = await db.createPaymentRequest(f1, "once_off");
    assert.equal(o2!.token, o1!.token);
    opened = await openLink(o1!.token);
    assert.equal(opened.status, 200);
    assert.equal(opened.fields!.subscription_type, undefined, "a one-off is a single payment");
    ok("one-off links: re-sending keeps the same link");

    // 11. Re-subscribe (Gomolemo's case): active, PayFast subscription, payments stopped.
    const g = await make("7");
    assert.equal((await db.getBillingDetails(g))!.resubscribeBlockReason, null);
    // Auto cancel off: nothing happens until the owner confirms they cancelled it in PayFast.
    const off = { store: db.controlStore, autoCancel: false, api: fakeApi({ ok: true }, { ok: true, status: "cancelled" }) };
    let rr = await endOldSubscription(g, off);
    assert.ok(!rr.ok && rr.manualRequired);
    assert.equal((await db.getSignup(g))!.payfast_subscription_ended_at, null, "unchanged until confirmed");
    rr = await endOldSubscription(g, off, { ownerConfirmed: true });
    assert.equal(rr.ok, true);
    row = (await db.getSignup(g))!;
    assert.ok(row.payfast_subscription_ended_at, "old subscription marked ended");
    assert.equal(row.payment_status, "active", "the customer stays active");
    let listedRow = (await db.getPaymentFailedCustomers()).find((p) => p.id === g);
    assert.equal(listedRow?.kind, "not_debited", "shows in Payment failed while not being debited");
    const r1 = await db.createPaymentRequest(g, "restart");
    const r2 = await db.createPaymentRequest(g, "restart");
    assert.equal(r2!.token, r1!.token, "pressed twice: same link, the first one still works");
    opened = await openLink(r1!.token);
    assert.equal(opened.status, 200);
    assert.equal(opened.fields!.billing_date, undefined, "a normal subscription checkout - PayFast's default debit day");
    assert.equal(opened.fields!.amount, "200.00", "the plan amount is taken at checkout");
    assert.equal(opened.fields!.subscription_type, "1", "it is a subscription");
    // He pays: the notification carries the NEW subscription's token.
    const fresh = (await db.getSignup(g))!;
    assert.equal(decideItn(db.billingStateOf(fresh), "COMPLETE", "restart", { staleSubscription: true }), "activate_restart");
    await db.activateRestart(g, "tok-new-7");
    await db.markPaymentRequestPaid(r1!.id);
    row = (await db.getSignup(g))!;
    assert.equal(row.payfast_subscription_token, "tok-new-7", "the new subscription replaces the old");
    assert.equal(row.payfast_subscription_ended_at, null);
    const { rows: sd } = await client.query(
      "select start_date::text as d, (now() at time zone 'Africa/Johannesburg')::date::text as today from signups where id = $1",
      [g]
    );
    assert.equal(sd[0].d, sd[0].today, "counts from the day they paid");
    assert.equal(row.payment_status, "active");
    assert.equal((await db.getPaymentFailedCustomers()).find((p) => p.id === g), undefined, "off the Payment failed list");
    // A late notice from the OLD subscription changes nothing.
    assert.equal(decideItn(db.billingStateOf(row), "CANCELLED", null, { staleSubscription: true }), "ignore");
    ok("re-subscribe: old subscription ended first, normal subscription link, new subscription live from the day paid");

    // 12. PayFast cancelled (by the owner in PayFast's dashboard, before confirming here): the customer is not cancelled.
    const h = await make("8");
    assert.equal(decideItn(db.billingStateOf((await db.getSignup(h))!), "CANCELLED", null), "subscription_ended");
    await db.controlStore.markSubscriptionEnded(h);
    row = (await db.getSignup(h))!;
    assert.equal(row.payment_status, "active");
    assert.ok((await db.getPaymentFailedCustomers()).some((p) => p.id === h && p.kind === "not_debited"));
    ok("cancelled at PayFast: not cancelled here, listed as not being debited");

    console.log("ALL OK (rolled back - nothing kept)");
  } finally {
    await client.query("rollback");
    await client.end();
  }
}

main().catch((e) => {
  console.error("FAILED", e);
  process.exit(1);
});
