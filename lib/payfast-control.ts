import { controlStore } from "./db";
import { appApiConfig, createSubscriptionApi } from "./payfast-api";
import type { ControlDeps } from "./subscription-control";

/** The real dependencies: this app's database and its own PayFast account. */
export function liveControlDeps(): ControlDeps {
  return { store: controlStore, api: createSubscriptionApi(appApiConfig()) };
}
