import { NextRequest, NextResponse } from "next/server";
import { isAuthorized } from "@/lib/owner-auth";
import { getReconciliationCandidates } from "@/lib/db";
import { appApiConfig, createSubscriptionApi, type FetchResult } from "@/lib/payfast-api";
import { reconcile } from "@/lib/reconcile";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Every customer whose local status does not match their PayFast subscription. Asks PayFast for each token's state
 * (a few at a time), then compares with lib/reconcile.ts. Read-only: it changes nothing.
 */
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const candidates = await getReconciliationCandidates();
  const api = createSubscriptionApi(appApiConfig());

  const remote = new Map<string, FetchResult>();
  const withToken = candidates.filter((c) => c.token);
  for (let i = 0; i < withToken.length; i += 4) {
    const batch = withToken.slice(i, i + 4);
    const results = await Promise.all(batch.map((c) => api.fetch(c.token!)));
    batch.forEach((c, j) => remote.set(c.id, results[j]));
  }

  const rows = candidates
    .map((c) => {
      const r = remote.get(c.id) ?? null;
      const finding = reconcile(c, r);
      return finding
        ? {
            id: c.id,
            fullName: c.fullName,
            houseNumber: c.houseNumber,
            phase: c.phase,
            ...finding,
            payfastStatus: r?.ok ? r.statusText ?? r.status : null,
          }
        : null;
    })
    .filter((x) => x !== null);

  const order = { danger: 0, warning: 1, info: 2 } as const;
  rows.sort((a, b) => order[a.severity] - order[b.severity]);
  return NextResponse.json({ checkedAt: new Date().toISOString(), checked: candidates.length, rows });
}
