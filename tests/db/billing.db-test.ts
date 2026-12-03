/**
 * Billing scenario against the real database schema, inside ONE transaction that is always rolled back - nothing is
 * kept. Runs the billing part of db/schema.sql inside the transaction too, so it works before the migration.
 * PayFast is a fake: this never talks to PayFast.
 *
 *   npm run test:db
 */
import pg from "pg";
import fs from "node:fs";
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
    const { cancelCustomer, pauseCustomer } = await import("../../lib/subscription-control");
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
    let r = await cancelCustomer(b, { store: db.controlStore, api: fakeApi({ ok: false, error: "PayFast returned HTTP 500" }, { ok: false, error: "x" }) });
    assert.equal(r.ok, false);
    let row = (await db.getSignup(b))!;
    assert.equal(row.payment_status, "active", "not cancelled while PayFast has not confirmed");
    assert.equal(row.payfast_action_pending, "cancel");
    assert.ok((await db.getPendingPayfastActions()).some((p) => p.id === b), "on the dashboard alert");
    assert.ok(billingBlockReason(db.billingStateOf(row)), "billing blocked while unconfirmed");
    r = await cancelCustomer(b, { store: db.controlStore, api: fakeApi({ ok: true }, { ok: true, status: "cancelled" }) });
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
    r = await pauseCustomer(c, { store: db.controlStore, api: fakeApi({ ok: true }, { ok: true, status: "cancelled" }) });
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
