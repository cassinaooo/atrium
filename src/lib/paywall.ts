// Pure paywall helpers shared by the SubscriptionProvider + modal. Which popup a
// `free` user sees follows the free sub-state (ruling D), and the copy is the
// owner's VERBATIM wording (docs/customer-journey.md).
import type { SubscriptionState } from "./subscription";

export type PaywallKind = "demo" | "trial";

/** The paywall to show for a state, or null when the user isn't gated (demo/trial/
 *  full never see one). demo-expired → the demo-ended popup; trial-ended → the
 *  trial-ended popup. */
export function paywallKind(state: SubscriptionState): PaywallKind | null {
  if (state.tier !== "free") return null;
  return state.freeReason === "trial-ended" ? "trial" : "demo";
}

// VERBATIM copy — do not reword without an owner sign-off.
export const PAYWALL_COPY: Record<PaywallKind, { title: string; body: string }> = {
  demo: {
    title: "Enjoyed the demo?",
    body: "Add your payment information to continue with a free 2 weeks trial.",
  },
  trial: {
    title: "Your trial has ended",
    body: "We hope you've enjoyed the app so far. For access to all features please consider subscribing.",
  },
};
