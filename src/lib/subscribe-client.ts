// Client helper: start a Stripe Checkout and send the browser to it. Kept off the
// components so the one network shape lives in a single place.
import { apiFetch } from "./api-fetch";
import { trackEvent } from "./telemetry";
import { captureError } from "./telemetry";
import type { PaywallKind } from "./paywall";

/** POST the checkout route and redirect to the returned hosted Stripe URL. Emits
 *  the `subscription.checkout_started` funnel step. Throws on failure so the caller
 *  can surface an error (the button re-enables). */
export async function startCheckout(kind?: PaywallKind): Promise<void> {
  trackEvent("subscription.checkout_started", kind ? { kind } : {});
  const res = await apiFetch("/api/stripe/checkout", { method: "POST" });
  if (!res.ok) {
    captureError(new Error(`checkout ${res.status}`), { where: "startCheckout" });
    throw new Error("Could not start checkout");
  }
  const { url } = (await res.json()) as { url?: string };
  if (!url) throw new Error("No checkout URL");
  // External Stripe URL (absolute) — a full navigation, not a client route.
  window.location.href = url;
}
