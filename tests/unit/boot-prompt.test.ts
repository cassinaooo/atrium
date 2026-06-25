import { describe, it, expect } from "vitest";
import { pickBootPrompt } from "@/lib/boot-prompt";

// The sequencer guarantees AT MOST ONE boot-time prompt shows per app launch, so
// the install prompt and the notification explainer never stack / collide.
describe("pickBootPrompt", () => {
  it("shows nothing when neither is eligible", () => {
    expect(pickBootPrompt({ installEligible: false, notifEligible: false })).toBeNull();
  });

  it("install takes priority when BOTH are eligible (install-first funnel)", () => {
    expect(pickBootPrompt({ installEligible: true, notifEligible: true })).toBe("install");
  });

  it("shows install when only install is eligible", () => {
    expect(pickBootPrompt({ installEligible: true, notifEligible: false })).toBe("install");
  });

  it("falls back to the notification explainer when only it is eligible", () => {
    expect(pickBootPrompt({ installEligible: false, notifEligible: true })).toBe("notif");
  });
});
