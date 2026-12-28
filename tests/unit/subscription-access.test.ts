import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// getUserSubscription must NEVER throw into the root layout: a build-time prerender
// (DISABLE_AUTH stub session but no DATABASE_URL yet) or a runtime DB blip resolves
// to the generous `demo` default instead of failing the build / 500-ing every page.
vi.mock("@/lib/subscription-db", () => ({ getSubscription: vi.fn() }));

import { getSubscription } from "@/lib/subscription-db";
import { getUserSubscription } from "@/lib/subscription-access";

const NOW = Date.parse("2026-07-15T00:00:00.000Z");

beforeEach(() => vi.clearAllMocks());
afterEach(() => vi.unstubAllEnvs());

describe("getUserSubscription", () => {
  it("returns full access without querying the DB when DISABLE_BILLING=true", async () => {
    vi.stubEnv("DISABLE_BILLING", "true");
    expect(await getUserSubscription("g", NOW)).toEqual({ tier: "full" });
    expect(getSubscription).not.toHaveBeenCalled();
  });

  it("derives the tier from the row", () => {
    vi.mocked(getSubscription).mockResolvedValue({
      google_id: "g",
      payment_status: "regular",
      first_engagement_at: null,
      trial_ends_at: null,
      trial_duration_days: 14,
      stripe_customer_id: null,
      stripe_subscription_id: null,
      cancel_at_period_end: false,
      period_ends_at: null,
    });
    return expect(getUserSubscription("g", NOW)).resolves.toEqual({ tier: "full" });
  });

  it("defaults to demo for a missing row", async () => {
    vi.mocked(getSubscription).mockResolvedValue(null);
    expect(await getUserSubscription("g", NOW)).toEqual({ tier: "demo" });
  });

  it("defaults to demo on a DB error (no DATABASE_URL at build, or a runtime blip)", async () => {
    vi.mocked(getSubscription).mockRejectedValue(new Error("Missing required environment variable: DATABASE_URL"));
    expect(await getUserSubscription("g", NOW)).toEqual({ tier: "demo" });
  });
});
