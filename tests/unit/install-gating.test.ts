import { describe, it, expect } from "vitest";
import {
  installEligible,
  defaultInstallState,
  recordDismissed,
  recordDenied,
  recordInstalled,
  DISMISS_COOLDOWN_MS,
  type InstallState,
} from "@/lib/install-gating";

const NOW = 1_700_000_000_000;
const base = (over: Partial<Parameters<typeof installEligible>[0]> = {}) => ({
  state: defaultInstallState(),
  isStandalone: false,
  canInstall: true,
  now: NOW,
  ...over,
});

describe("DISMISS_COOLDOWN_MS", () => {
  it("is 48 hours", () => {
    expect(DISMISS_COOLDOWN_MS).toBe(48 * 60 * 60 * 1000);
  });
});

describe("installEligible", () => {
  it("shows for a fresh client that can install", () => {
    expect(installEligible(base())).toBe(true);
  });

  it("never shows when already running standalone (installed)", () => {
    expect(installEligible(base({ isStandalone: true }))).toBe(false);
  });

  it("never shows when the platform offers no install method", () => {
    expect(installEligible(base({ canInstall: false }))).toBe(false);
  });

  it("never shows again after an explicit denial — permanent", () => {
    expect(installEligible(base({ state: recordDenied() }))).toBe(false);
  });

  it("never shows again after a recorded install", () => {
    expect(installEligible(base({ state: recordInstalled() }))).toBe(false);
  });

  describe("dismiss → 48h cooldown", () => {
    it("hides within 48h of a dismiss", () => {
      const state = recordDismissed(NOW);
      expect(installEligible(base({ state, now: NOW + 1000 }))).toBe(false);
      expect(installEligible(base({ state, now: NOW + DISMISS_COOLDOWN_MS - 1 }))).toBe(false);
    });
    it("shows again once 48h have elapsed", () => {
      const state = recordDismissed(NOW);
      expect(installEligible(base({ state, now: NOW + DISMISS_COOLDOWN_MS }))).toBe(true);
      expect(installEligible(base({ state, now: NOW + DISMISS_COOLDOWN_MS + 60_000 }))).toBe(true);
    });
  });
});

describe("state reducers", () => {
  it("recordDismissed stamps the dismiss time", () => {
    const s: InstallState = recordDismissed(NOW);
    expect(s).toEqual({ outcome: "dismissed", dismissedAt: NOW });
  });
  it("recordDenied is permanent (no timestamp)", () => {
    expect(recordDenied()).toEqual({ outcome: "denied", dismissedAt: null });
  });
  it("recordInstalled is permanent", () => {
    expect(recordInstalled()).toEqual({ outcome: "installed", dismissedAt: null });
  });
  it("defaultInstallState is a clean slate", () => {
    expect(defaultInstallState()).toEqual({ outcome: "none", dismissedAt: null });
  });
});
