// Server-side subscription resolution: read the primitives + derive the tier, in
// one place, so every gate (TTS route, refine route, SSR) agrees with the client.
// Server-only (pulls src/lib/pg.ts) — never import from a client bundle.
import { getSubscription } from "./subscription-db";
import { deriveSubscription, type SubscriptionState } from "./subscription";

/** Resolve a user's current subscription state (tier + free sub-state) from the DB.
 *  A missing row (shouldn't happen for an authed user) defaults to `demo` — the
 *  generous side, so a lookup miss never wrongly locks a legit user out. */
export async function getUserSubscription(googleId: string, now: number = Date.now()): Promise<SubscriptionState> {
  const row = await getSubscription(googleId);
  if (!row) return { tier: "demo" };
  return deriveSubscription(row, now);
}
