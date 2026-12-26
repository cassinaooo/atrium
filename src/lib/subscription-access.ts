// Server-side subscription resolution: read the primitives + derive the tier, in
// one place, so every gate (TTS route, refine route, SSR) agrees with the client.
// Server-only (pulls src/lib/pg.ts) — never import from a client bundle.
import { getSubscription } from "./subscription-db";
import { deriveSubscription, type SubscriptionState } from "./subscription";

/** True when self-hosting with billing disabled (DISABLE_BILLING=true).
 *  Every signed-in user gets unrestricted `full` access and the Settings
 *  Subscription card is hidden. */
export function isBillingDisabled(): boolean {
  return process.env.DISABLE_BILLING === "true";
}

/** Resolve a user's current subscription state (tier + free sub-state) from the DB.
 *  Defaults to `demo` — the generous side — for a missing row OR any DB error, so a
 *  lookup miss never wrongly locks a legit user out. It also never throws into the
 *  root layout: a build-time prerender (DISABLE_AUTH stub session, but NO DATABASE_URL
 *  yet — the documented prerender-vs-pg trap) resolves to demo instead of failing the
 *  build, and a runtime DB blip degrades to full access rather than 500-ing every page. */
export async function getUserSubscription(googleId: string, now: number = Date.now()): Promise<SubscriptionState> {
  if (isBillingDisabled()) return { tier: "full" };
  try {
    const row = await getSubscription(googleId);
    if (!row) return { tier: "demo" };
    return deriveSubscription(row, now);
  } catch {
    return { tier: "demo" };
  }
}
