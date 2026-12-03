import { controlStore } from "./db";
import { appApiConfig, createSubscriptionApi } from "./payfast-api";
import type { ControlDeps } from "./subscription-control";

/**
 * Automatic cancelling through PayFast's API. OFF unless PAYFAST_AUTO_CANCEL is exactly "on" - and it stays off until
 * the call has passed the test on our own PayFast sandbox account. Read-only checks (the PayFast check panel) are not
 * affected.
 */
export function payfastAutoCancelEnabled(): boolean {
  return process.env.PAYFAST_AUTO_CANCEL?.trim() === "on";
}

/** The real dependencies: this app's database and its own PayFast account. */
export function liveControlDeps(): ControlDeps {
  return { store: controlStore, api: createSubscriptionApi(appApiConfig()), autoCancel: payfastAutoCancelEnabled() };
}
