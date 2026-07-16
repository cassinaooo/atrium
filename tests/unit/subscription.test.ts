import { describe, it, expect } from "vitest";
import {
  deriveSubscription,
  canUseAudio,
  canRefine,
  DEMO_WINDOW_MS,
  type SubscriptionPrimitives,
} from "@/lib/subscription";

// The SINGLE source of truth for the subscription TIER (demo/free/trial/full) and
// what it gates. Pure — derived from the stored primitives + the current time, so
// client and server always agree and the tier can't drift. Encodes the owner's
// rulings verbatim (see docs/customer-journey.md §2/§3).

const HOUR = 60 * 60 * 1000;
const T0 = Date.parse("2026-07-15T00:00:00.000Z");

function primitives(over: Partial<SubscriptionPrimitives> = {}): SubscriptionPrimitives {
  return {
    payment_status: "none",
    first_engagement_at: null,
    trial_ends_at: null,
    ...over,
  };
}

describe("deriveSubscription — demo → free (no card, payment_status 'none')", () => {
  it("is demo before any engagement (all features)", () => {
    expect(deriveSubscription(primitives(), T0)).toEqual({ tier: "demo" });
  });

  it("stays demo within 24h of the first engagement", () => {
    const s = primitives({ first_engagement_at: new Date(T0).toISOString() });
    expect(deriveSubscription(s, T0 + 23 * HOUR)).toEqual({ tier: "demo" });
  });

  it("downgrades to free 24h after the first engagement (demo-expired, never trialed)", () => {
    const s = primitives({ first_engagement_at: new Date(T0).toISOString() });
    expect(deriveSubscription(s, T0 + DEMO_WINDOW_MS + 1)).toEqual({
      tier: "free",
      freeReason: "demo-expired",
    });
  });

  it("downgrades exactly at the 24h boundary", () => {
    const s = primitives({ first_engagement_at: new Date(T0).toISOString() });
    expect(deriveSubscription(s, T0 + DEMO_WINDOW_MS)).toEqual({
      tier: "free",
      freeReason: "demo-expired",
    });
  });
});

describe("deriveSubscription — trial (payment_status 'acquired')", () => {
  it("is trial while now < trial_ends_at", () => {
    const s = primitives({
      payment_status: "acquired",
      trial_ends_at: new Date(T0 + 14 * 24 * HOUR).toISOString(),
    });
    expect(deriveSubscription(s, T0 + 24 * HOUR)).toEqual({ tier: "trial" });
  });

  it("falls to free (trial-ended) once trial_ends_at passes without a payment", () => {
    const s = primitives({
      payment_status: "acquired",
      trial_ends_at: new Date(T0).toISOString(),
    });
    expect(deriveSubscription(s, T0 + 1)).toEqual({ tier: "free", freeReason: "trial-ended" });
  });

  it("is trial when trial_ends_at is not yet set (just acquired)", () => {
    const s = primitives({ payment_status: "acquired", trial_ends_at: null });
    expect(deriveSubscription(s, T0)).toEqual({ tier: "trial" });
  });
});

describe("deriveSubscription — full (paying / gift / dunning grace)", () => {
  it("is full for a paying customer (regular)", () => {
    expect(deriveSubscription(primitives({ payment_status: "regular" }), T0)).toEqual({ tier: "full" });
  });

  it("is full for a grandfathered gift user", () => {
    expect(deriveSubscription(primitives({ payment_status: "gift" }), T0)).toEqual({ tier: "full" });
  });

  it("KEEPS full access during a payment failure (dunning grace, ruling E)", () => {
    expect(deriveSubscription(primitives({ payment_status: "failure" }), T0)).toEqual({ tier: "full" });
  });
});

describe("deriveSubscription — unsubscribed", () => {
  it("is free (trial-ended copy) once the subscription is actually gone", () => {
    expect(deriveSubscription(primitives({ payment_status: "unsubscribed" }), T0)).toEqual({
      tier: "free",
      freeReason: "trial-ended",
    });
  });
});

describe("feature gating — free is the only tier without audio/refine", () => {
  it("allows audio + refine for demo, trial, full; denies for free", () => {
    for (const tier of ["demo", "trial", "full"] as const) {
      expect(canUseAudio({ tier })).toBe(true);
      expect(canRefine({ tier })).toBe(true);
    }
    expect(canUseAudio({ tier: "free" })).toBe(false);
    expect(canRefine({ tier: "free", freeReason: "demo-expired" })).toBe(false);
  });
});

describe("deriveSubscription — promo demo-duration override (engagement-anchored)", () => {
  // A promo's demo_duration_days replaces the default 24h window, still
  // anchored to the FIRST ENGAGEMENT (owner ruling): a "30-day demo" promo
  // keeps full features for 30 days of real use, not 30 days from signup.
  it("keeps demo for N days past first engagement when the override is set", () => {
    const s = primitives({ first_engagement_at: new Date(T0).toISOString(), demo_duration_days: 30 });
    expect(deriveSubscription(s, T0 + 29 * 24 * HOUR)).toEqual({ tier: "demo" });
    expect(deriveSubscription(s, T0 + 30 * 24 * HOUR)).toEqual({
      tier: "free",
      freeReason: "demo-expired",
    });
  });

  it("null/absent override keeps the default 24h window", () => {
    const s = primitives({ first_engagement_at: new Date(T0).toISOString(), demo_duration_days: null });
    expect(deriveSubscription(s, T0 + DEMO_WINDOW_MS - 1)).toEqual({ tier: "demo" });
    expect(deriveSubscription(s, T0 + DEMO_WINDOW_MS)).toEqual({
      tier: "free",
      freeReason: "demo-expired",
    });
  });

  it("a never-engaging user stays in demo regardless of the override", () => {
    const s = primitives({ demo_duration_days: 30 });
    expect(deriveSubscription(s, T0 + 365 * 24 * HOUR)).toEqual({ tier: "demo" });
  });
});
