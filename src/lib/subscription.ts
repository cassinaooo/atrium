// The SINGLE source of truth for a user's subscription TIER and what it gates.
//
// The tier (demo/free/trial/full) is DERIVED — never stored — from the payment
// primitives on the users row plus the current time, by this ONE pure function
// used on both the client (hide UI) and the server (reject requests). Storing it
// would let it drift out of sync with payment_status and the timers; deriving it
// keeps the two surfaces identical by construction. See docs/customer-journey.md.
//
// Encodes the owner's rulings:
//   - demo → free 24h after the FIRST engagement (2-min non-sample listen).
//   - trial anchored to CARD-ADD (trial_ends_at = acquired_at + trial_duration).
//   - `free` has two sub-states with different popup copy: demo-expired vs
//     trial-ended.
//   - a payment `failure` KEEPS full access during Stripe's dunning grace.

export type PaymentStatus =
  | "none"
  | "acquired"
  | "regular"
  | "failure"
  | "unsubscribed"
  | "gift";

export type Tier = "demo" | "free" | "trial" | "full";

// Which popup a `free` user sees (ruling D). demo-expired = never trialed →
// "Enjoyed the demo? …free 2-week trial"; trial-ended = "Your trial has ended".
export type FreeReason = "demo-expired" | "trial-ended";

export interface SubscriptionState {
  tier: Tier;
  freeReason?: FreeReason;
}

// The stored primitives this derives from (a subset of the users row).
export interface SubscriptionPrimitives {
  payment_status: PaymentStatus;
  first_engagement_at: string | null; // ISO; set when first 2-min non-sample listen lands
  trial_ends_at: string | null; // ISO; acquired_at + trial_duration
  // Promo override of the demo window, in DAYS (signup promos set it — see
  // attribution-server.ts). null/absent = the default 24h window. Still
  // anchored to the first engagement (owner ruling: a "30-day demo" promo is
  // 30 days of real use, not 30 days from signup).
  demo_duration_days?: number | null;
}

// The demo lasts 24h PAST the first engagement, then the user drops to free.
export const DEMO_WINDOW_MS = 24 * 60 * 60 * 1000;

/** Derive the subscription tier (+ the free sub-state) from the stored primitives
 *  and the current time (ms since epoch — pass an explicit `now` so it's pure and
 *  the same input always yields the same output). */
export function deriveSubscription(p: SubscriptionPrimitives, now: number): SubscriptionState {
  switch (p.payment_status) {
    // Paying, grandfathered, or in dunning grace → full access.
    case "regular":
    case "gift":
    case "failure": // ruling E: keep full access while Stripe retries
      return { tier: "full" };

    // Card on file, before the first successful payment → trial until trial_ends_at.
    case "acquired": {
      const end = p.trial_ends_at ? Date.parse(p.trial_ends_at) : null;
      if (end === null || now < end) return { tier: "trial" };
      // Trial lapsed without a payment (awaiting the webhook that flips the status).
      return { tier: "free", freeReason: "trial-ended" };
    }

    // Subscription actually cancelled/ended → free, with trial-ended copy.
    case "unsubscribed":
      return { tier: "free", freeReason: "trial-ended" };

    // No card yet → demo until the window past the first engagement (24h, or a
    // signup promo's demo_duration_days), then free.
    case "none":
    default: {
      const eng = p.first_engagement_at ? Date.parse(p.first_engagement_at) : null;
      const windowMs = p.demo_duration_days
        ? p.demo_duration_days * 24 * 60 * 60 * 1000
        : DEMO_WINDOW_MS;
      if (eng === null || now < eng + windowMs) return { tier: "demo" };
      return { tier: "free", freeReason: "demo-expired" };
    }
  }
}

/** `free` is the ONLY tier that loses TTS / the mini player. demo, trial and full
 *  all have audio. */
export function canUseAudio(state: SubscriptionState): boolean {
  return state.tier !== "free";
}

/** Refine is gated exactly like audio — off only for `free`. */
export function canRefine(state: SubscriptionState): boolean {
  return state.tier !== "free";
}
