/**
 * PayFast SANDBOX test of the subscription API calls (fetch and cancel). It never touches the live account:
 *
 *  - It reads ONLY three variables, from .env.sandbox (loaded by the npm script with --env-file=.env.sandbox):
 *      PAYFAST_SANDBOX_MERCHANT_ID, PAYFAST_SANDBOX_MERCHANT_KEY, PAYFAST_SANDBOX_PASSPHRASE
 *    It does not read PAYFAST_MERCHANT_ID / PAYFAST_MERCHANT_KEY / PAYFAST_PASSPHRASE (the app's own, live in
 *    production) and does not call getPayFastConfig() or appApiConfig(). If any sandbox variable is missing it stops.
 *    There is no fallback.
 *  - It refuses the shared public sandbox merchant (10000100), and refuses a merchant ID that matches the app's own
 *    PAYFAST_MERCHANT_ID in the environment or in .env.vercel.pulled. NOTE: Vercel does not download secret values,
 *    so .env.vercel.pulled has the PayFast values blank and that one comparison usually has nothing to compare - the
 *    protections that always hold are the two below and above: only PAYFAST_SANDBOX_* is read, and only
 *    sandbox.payfast.co.za is ever contacted (a sandbox host cannot touch live subscriptions).
 *  - Every request URL is checked to be https://sandbox.payfast.co.za before it is sent. Anything else stops the run.
 *
 * Usage:
 *   npm run payfast:sandbox -- probe              signs a request for a made-up token: shows whether PayFast accepts our signature
 *   npm run payfast:sandbox -- checkout           writes a local page that starts a sandbox subscription (pay with a sandbox buyer)
 *   npm run payfast:sandbox -- run <token>        fetch -> cancel -> fetch -> cancel again, on a sandbox subscription you created
 */
import fs from "node:fs";
import path from "node:path";
import { createSubscriptionApi, apiHeaders, type PayfastApiConfig } from "../lib/payfast-api";

const SANDBOX_HOST = "sandbox.payfast.co.za";
const SANDBOX_BASE = `https://${SANDBOX_HOST}`;
const PUBLIC_SANDBOX_MERCHANT = "10000100";

function abort(message: string): never {
  console.error(`\nABORTED: ${message}\nNothing was sent to PayFast.\n`);
  process.exit(1);
}

function liveMerchantIds(): string[] {
  const ids: string[] = [];
  if (process.env.PAYFAST_MERCHANT_ID) ids.push(process.env.PAYFAST_MERCHANT_ID.trim());
  const pulled = path.join(process.cwd(), ".env.vercel.pulled");
  if (fs.existsSync(pulled)) {
    const line = fs.readFileSync(pulled, "utf8").split(/\r?\n/).find((l) => l.startsWith("PAYFAST_MERCHANT_ID="));
    if (line) ids.push(line.slice("PAYFAST_MERCHANT_ID=".length).replace(/^"|"$/g, "").trim());
  }
  return ids;
}

function sandboxConfig(): PayfastApiConfig & { merchantKey: string } {
  const merchantId = process.env.PAYFAST_SANDBOX_MERCHANT_ID?.trim();
  const merchantKey = process.env.PAYFAST_SANDBOX_MERCHANT_KEY?.trim();
  const passphrase = process.env.PAYFAST_SANDBOX_PASSPHRASE?.trim();
  if (!merchantId || !merchantKey || !passphrase) {
    abort("PAYFAST_SANDBOX_MERCHANT_ID, PAYFAST_SANDBOX_MERCHANT_KEY and PAYFAST_SANDBOX_PASSPHRASE must all be set in .env.sandbox.");
  }
  if (merchantId === PUBLIC_SANDBOX_MERCHANT) abort("that is the shared public sandbox merchant - use your own sandbox account.");
  if (liveMerchantIds().includes(merchantId)) abort("the sandbox merchant ID matches the app's own (live) merchant ID.");
  return { merchantId, merchantKey, passphrase, baseUrl: SANDBOX_BASE };
}

/** Every request goes through here: anything that is not https://sandbox.payfast.co.za stops the run before sending. */
const sandboxOnlyFetch: typeof fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
  if (url.protocol !== "https:" || url.hostname !== SANDBOX_HOST) abort(`refusing to send a request to ${url.origin} - only ${SANDBOX_BASE} is allowed.`);
  console.log(`  -> ${init?.method ?? "GET"} ${url.href}`);
  return fetch(url, init);
};

async function main() {
  const [mode, token] = process.argv.slice(2);
  const config = sandboxConfig();
  if (new URL(config.baseUrl).hostname !== SANDBOX_HOST) abort(`base URL is ${config.baseUrl}, not ${SANDBOX_BASE}.`);
  console.log(`Sandbox merchant ${config.merchantId.slice(0, 3)}..., base ${config.baseUrl}`);
  const api = createSubscriptionApi(config, sandboxOnlyFetch);

  if (mode === "probe") {
    const r = await api.fetch("00000000-0000-0000-0000-000000000000");
    console.log("fetch(made-up token):", JSON.stringify({ ok: r.ok, httpStatus: r.httpStatus, error: r.error, body: r.body }, null, 2));
    console.log("\nHTTP 401 'Merchant authorization failed' = signature or host not accepted. 400/404 about the token = signature accepted.");
    return;
  }

  if (mode === "checkout") {
    // A sandbox subscription checkout, signed with the sandbox merchant - the same field set as lib/payfast.ts.
    const { phpUrlEncode } = await import("../lib/payfast");
    const crypto = await import("node:crypto");
    const fields: [string, string][] = [
      ["merchant_id", config.merchantId],
      ["merchant_key", config.merchantKey],
      ["return_url", "https://example.com/return"],
      ["cancel_url", "https://example.com/cancel"],
      ["name_first", "Sandbox"],
      ["name_last", "Tester"],
      ["m_payment_id", `sandbox-${Date.now()}`],
      ["amount", "200.00"],
      ["item_name", "OGP sandbox subscription test"],
      ["subscription_type", "1"],
      ["recurring_amount", "200.00"],
      ["frequency", "3"],
      ["cycles", "0"],
    ];
    const signature = crypto
      .createHash("md5")
      .update(`${fields.map(([k, v]) => `${k}=${phpUrlEncode(v)}`).join("&")}&passphrase=${phpUrlEncode(config.passphrase)}`)
      .digest("hex");
    const inputs = [...fields, ["signature", signature]].map(([k, v]) => `<input type="hidden" name="${k}" value="${v}">`).join("\n");
    const out = path.join(process.cwd(), ".payfast-sandbox-checkout.html");
    fs.writeFileSync(out, `<!doctype html><meta charset="utf-8"><title>Sandbox checkout</title><form method="post" action="${SANDBOX_BASE}/eng/process">${inputs}<button>Start sandbox subscription</button></form>`);
    console.log(`Wrote ${out}. Open it, pay with a sandbox buyer, then copy the subscription token from the sandbox dashboard.`);
    return;
  }

  if (mode === "run") {
    if (!token) abort("give the sandbox subscription token: npm run payfast:sandbox -- run <token>");
    console.log("\n1. fetch (expect active)");
    console.log(JSON.stringify(await api.fetch(token), null, 2));
    console.log("\n2. cancel");
    console.log(JSON.stringify(await api.cancel(token), null, 2));
    console.log("\n3. fetch (expect cancelled)");
    console.log(JSON.stringify(await api.fetch(token), null, 2));
    console.log("\n4. cancel again (the shape of PayFast's error for an already-cancelled subscription)");
    console.log(JSON.stringify(await api.cancel(token), null, 2));
    return;
  }

  // Headers only, nothing sent: useful to compare with PayFast's own signature tool.
  console.log("Modes: probe | checkout | run <token>");
  console.log("Example signed headers:", apiHeaders(config));
}

main();
