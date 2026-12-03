import { billingBlockReason, type BillingState } from "./billing-guard";
import type { FetchResult } from "./payfast-api";

/**
 * Does our record of a customer agree with PayFast? Pure, so it is unit tested. The route fetches each token's state
 * from PayFast and passes it in here.
 */

export interface ReconLocal extends BillingState {
  id: string;
  fullName: string;
  houseNumber: string;
  phase: number | null;
  plan: string;
  paymentMethod: "payfast" | "eft" | "cash";
  token: string | null;
  subscriptionEnded: boolean;
}

export type ReconSeverity = "danger" | "warning" | "info";

export interface ReconFinding {
  severity: ReconSeverity;
  problem: string;
  /** What the owner can do about it, in the panel. */
  action: "cancel_at_payfast" | "retry_payfast_action" | "send_restart_link" | "check_payfast" | "none";
}

function capitalised(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function localLabel(s: ReconLocal): string {
  if (s.status === "cancelled") return "cancelled";
  if (s.status === "archived") return "archived";
  if (s.paused && s.resumeRequested) return "resumed, waiting for payment";
  if (s.paused) return "paused";
  return s.status;
}

/** Null when everything agrees. */
export function reconcile(local: ReconLocal, remote: FetchResult | null): ReconFinding | null {
  if (local.pendingAction) {
    return {
      severity: "danger",
      problem: `${local.pendingAction === "cancel" ? "Cancel" : "Pause"} was not confirmed by PayFast - they may still be billed.`,
      action: "retry_payfast_action",
    };
  }

  const blocked = billingBlockReason(local) !== null || (local.paused && !local.resumeRequested);
  const subscriber = local.plan !== "once-off" && local.paymentMethod === "payfast";

  if (local.token && remote) {
    if (!remote.ok) {
      return { severity: "warning", problem: `Could not check with PayFast: ${remote.error ?? "no answer"}`, action: "check_payfast" };
    }
    if (blocked && remote.status === "active") {
      return {
        severity: "danger",
        problem: `${capitalised(localLabel(local))} here, but PayFast still has the subscription active - they are still being billed.`,
        action: "cancel_at_payfast",
      };
    }
    if (blocked && remote.status === "paused") {
      return {
        severity: "warning",
        problem: `${capitalised(localLabel(local))} here, but PayFast has the subscription paused, not cancelled - it could resume billing.`,
        action: "cancel_at_payfast",
      };
    }
    if (!blocked && local.resumeRequested) {
      return { severity: "info", problem: "Resumed - waiting for the new subscription's first payment.", action: "send_restart_link" };
    }
    if (!blocked && subscriber && local.status === "active" && !local.subscriptionEnded && remote.status !== "active") {
      return {
        severity: "warning",
        problem: `Active here, but PayFast shows the subscription as ${remote.statusText ?? remote.status} - they are not being billed.`,
        action: "send_restart_link",
      };
    }
  }

  if (!blocked && local.resumeRequested) {
    return { severity: "info", problem: "Resumed - waiting for the new subscription's first payment.", action: "send_restart_link" };
  }

  if (!blocked && subscriber && local.status === "active") {
    if (!local.token) {
      return { severity: "warning", problem: "Active here, but there is no PayFast subscription on record.", action: "send_restart_link" };
    }
    if (local.subscriptionEnded) {
      return { severity: "warning", problem: "Active here, but their PayFast subscription was cancelled - they are not being billed.", action: "send_restart_link" };
    }
  }

  return null;
}
