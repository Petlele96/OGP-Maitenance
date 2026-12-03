import crypto from "node:crypto";
import { getPayFastConfig, phpUrlEncode } from "./payfast";

/**
 * PayFast's REST API, for the two subscription calls we need: cancel, and fetch (what state PayFast thinks the
 * subscription is in). Checkout and ITN live in lib/payfast.ts and are unchanged.
 *
 * Request signing, from PayFast's API rules: the merchant-id, version and timestamp headers, plus any body or query
 * parameters, plus the passphrase, sorted alphabetically by name, URL-encoded as name=value pairs joined with "&",
 * MD5 hex. The signature goes in its own header and the passphrase is never sent.
 *
 * Which host serves the sandbox API is confirmed by the sandbox run (scripts/payfast-sandbox-test.ts), not assumed.
 */

export const LIVE_API_BASE = "https://api.payfast.co.za";
export const SANDBOX_API_BASE = "https://sandbox.payfast.co.za";

export interface PayfastApiConfig {
  merchantId: string;
  passphrase: string;
  /** Scheme and host only, no trailing slash. */
  baseUrl: string;
}

export type RemoteStatus = "active" | "cancelled" | "paused" | "unknown";

export interface ApiResult {
  ok: boolean;
  /** PayFast's own words when it refused, or the network error. Shown to the owner as is. */
  error?: string;
  httpStatus?: number;
  body?: unknown;
}

export interface FetchResult extends ApiResult {
  status?: RemoteStatus;
  statusText?: string;
}

export interface SubscriptionApi {
  cancel(token: string): Promise<ApiResult>;
  fetch(token: string): Promise<FetchResult>;
}

/** The app's own PayFast account (the same env vars as checkout). Live mode talks to the live API. */
export function appApiConfig(): PayfastApiConfig {
  const c = getPayFastConfig();
  return {
    merchantId: c.merchantId,
    passphrase: c.passphrase,
    baseUrl: c.testMode ? process.env.PAYFAST_API_SANDBOX_BASE?.trim() || SANDBOX_API_BASE : LIVE_API_BASE,
  };
}

/** "2026-12-03T14:05:09+02:00" - South African time, seconds precision, explicit offset. */
export function apiTimestamp(now: Date = new Date()): string {
  const sast = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  return `${sast.toISOString().slice(0, 19)}+02:00`;
}

export function apiSignature(fields: Record<string, string>, passphrase: string): string {
  const all: Record<string, string> = { ...fields, passphrase };
  const query = Object.keys(all)
    .sort()
    .map((k) => `${k}=${phpUrlEncode(all[k])}`)
    .join("&");
  return crypto.createHash("md5").update(query, "utf8").digest("hex");
}

export function apiHeaders(config: PayfastApiConfig, params: Record<string, string> = {}, now?: Date): Record<string, string> {
  const base = { "merchant-id": config.merchantId, version: "v1", timestamp: apiTimestamp(now) };
  return { ...base, signature: apiSignature({ ...base, ...params }, config.passphrase) };
}

/** PayFast's fetch response: status 1 = active, 0 = cancelled, plus a status_text. */
export function parseRemoteStatus(body: unknown): { status: RemoteStatus; statusText?: string } {
  const response = (body as { data?: { response?: unknown } } | null)?.data?.response;
  if (!response || typeof response !== "object") return { status: "unknown" };
  const r = response as { status?: unknown; status_text?: unknown };
  const text = typeof r.status_text === "string" ? r.status_text : undefined;
  const lower = text?.toLowerCase() ?? "";
  if (lower.includes("pause")) return { status: "paused", statusText: text };
  if (lower.includes("cancel")) return { status: "cancelled", statusText: text };
  if (lower.includes("active")) return { status: "active", statusText: text };
  if (r.status === 1 || r.status === "1") return { status: "active", statusText: text };
  if (r.status === 0 || r.status === "0") return { status: "cancelled", statusText: text };
  return { status: "unknown", statusText: text };
}

function errorText(body: unknown, httpStatus: number): string {
  const b = body as { data?: { message?: unknown; response?: unknown }; message?: unknown; status?: unknown } | null;
  const message =
    (typeof b?.data?.message === "string" && b.data.message) ||
    (typeof b?.data?.response === "string" && b.data.response) ||
    (typeof b?.message === "string" && b.message) ||
    null;
  return message ? `PayFast: ${message} (HTTP ${httpStatus})` : `PayFast returned HTTP ${httpStatus}`;
}

export function createSubscriptionApi(
  config: PayfastApiConfig,
  fetchImpl: typeof fetch = fetch
): SubscriptionApi {
  async function call(method: "GET" | "PUT", path: string): Promise<ApiResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetchImpl(`${config.baseUrl}${path}`, {
        method,
        headers: { ...apiHeaders(config), "content-type": "application/json" },
        signal: controller.signal,
        cache: "no-store",
      });
      const text = await res.text();
      let body: unknown = text;
      try {
        body = JSON.parse(text);
      } catch {
        /* not JSON - keep the text */
      }
      const success =
        res.ok && (body as { status?: unknown } | null)?.status !== "failed" && (body as { code?: unknown } | null)?.code !== 400;
      return success
        ? { ok: true, httpStatus: res.status, body }
        : { ok: false, httpStatus: res.status, body, error: errorText(body, res.status) };
    } catch (err) {
      const e = err as Error;
      return { ok: false, error: e.name === "AbortError" ? "PayFast did not answer within 15 seconds" : `Could not reach PayFast: ${e.message}` };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    cancel: (token) => call("PUT", `/subscriptions/${encodeURIComponent(token)}/cancel`),
    async fetch(token) {
      const r = await call("GET", `/subscriptions/${encodeURIComponent(token)}/fetch`);
      if (!r.ok) return r;
      return { ...r, ...parseRemoteStatus(r.body) };
    },
  };
}
