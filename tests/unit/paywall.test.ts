import { describe, it, expect } from "vitest";
import { paywallKind, PAYWALL_COPY } from "@/lib/paywall";

describe("paywallKind", () => {
  it("returns null for demo, trial and full (not gated)", () => {
    expect(paywallKind({ tier: "demo" })).toBeNull();
    expect(paywallKind({ tier: "trial" })).toBeNull();
    expect(paywallKind({ tier: "full" })).toBeNull();
  });

  it("shows the demo popup for a demo-expired free user", () => {
    expect(paywallKind({ tier: "free", freeReason: "demo-expired" })).toBe("demo");
  });

  it("shows the trial popup for a trial-ended free user", () => {
    expect(paywallKind({ tier: "free", freeReason: "trial-ended" })).toBe("trial");
  });

  it("defaults a free user with no reason to the demo popup (never the wrong 'trial ended' copy)", () => {
    expect(paywallKind({ tier: "free" })).toBe("demo");
  });
});

describe("PAYWALL_COPY", () => {
  it("keeps the owner's verbatim wording", () => {
    expect(PAYWALL_COPY.demo.body).toBe(
      "Add your payment information to continue with a free 2 weeks trial."
    );
    expect(PAYWALL_COPY.trial.title).toBe("Your trial has ended");
    expect(PAYWALL_COPY.trial.body).toContain("For access to all features please consider subscribing.");
  });
});
