import { describe, it, expect } from "vitest";
import {
  shouldShowExplainer,
  decideSaveAction,
  notificationStatus,
  type ExplainerGateInput,
} from "@/lib/notification-gating";

// Base "fresh client" input; each test overrides what it cares about.
const base: ExplainerGateInput = {
  surface: "home",
  permission: "default",
  homeSeen: false,
  sharedSeen: false,
  hasReceivedShares: false,
};

describe("shouldShowExplainer — home surface", () => {
  it("shows once on a fresh, undecided client", () => {
    expect(shouldShowExplainer({ ...base, surface: "home" })).toBe(true);
  });

  it("does not show again once the home opportunity was used", () => {
    expect(shouldShowExplainer({ ...base, surface: "home", homeSeen: true })).toBe(false);
  });

  it("never shows when permission is already granted", () => {
    expect(shouldShowExplainer({ ...base, surface: "home", permission: "granted" })).toBe(false);
  });

  it("never shows when notifications are unsupported", () => {
    expect(shouldShowExplainer({ ...base, surface: "home", permission: "unsupported" })).toBe(false);
  });

  it("does not show on home once the OS already decided (denied) — that is the shared-tab recovery surface", () => {
    expect(shouldShowExplainer({ ...base, surface: "home", permission: "denied" })).toBe(false);
  });
});

describe("shouldShowExplainer — shared surface (second, conditional opportunity)", () => {
  const shared: ExplainerGateInput = {
    surface: "shared",
    permission: "denied",
    homeSeen: true,
    sharedSeen: false,
    hasReceivedShares: true,
  };

  it("shows once when home was seen, permission is not granted, and there is ≥1 received share", () => {
    expect(shouldShowExplainer(shared)).toBe(true);
  });

  it("does not show before the home opportunity was used", () => {
    expect(shouldShowExplainer({ ...shared, homeSeen: false })).toBe(false);
  });

  it("does not show without at least one received share", () => {
    expect(shouldShowExplainer({ ...shared, hasReceivedShares: false })).toBe(false);
  });

  it("does not show a second time", () => {
    expect(shouldShowExplainer({ ...shared, sharedSeen: true })).toBe(false);
  });

  it("does not show when permission was granted in the meantime", () => {
    expect(shouldShowExplainer({ ...shared, permission: "granted" })).toBe(false);
  });

  it("also surfaces for an undecided client that has shares", () => {
    expect(shouldShowExplainer({ ...shared, permission: "default" })).toBe(true);
  });
});

describe("decideSaveAction — the OS prompt fires only on Save/Allow", () => {
  it("requests permission only when undecided and at least one type is enabled", () => {
    expect(decideSaveAction({ permission: "default", anyEnabled: true })).toEqual({
      requestPermission: true,
      subscribe: false,
      unsubscribe: false,
      showDeniedGuidance: false,
    });
  });

  it("subscribes (no prompt) when permission is already granted", () => {
    expect(decideSaveAction({ permission: "granted", anyEnabled: true })).toEqual({
      requestPermission: false,
      subscribe: true,
      unsubscribe: false,
      showDeniedGuidance: false,
    });
  });

  it("shows denied guidance (never re-prompts the OS) when permission is denied", () => {
    expect(decideSaveAction({ permission: "denied", anyEnabled: true })).toEqual({
      requestPermission: false,
      subscribe: false,
      unsubscribe: false,
      showDeniedGuidance: true,
    });
  });

  it("unsubscribes and never prompts when every type is disabled", () => {
    expect(decideSaveAction({ permission: "default", anyEnabled: false })).toEqual({
      requestPermission: false,
      subscribe: false,
      unsubscribe: true,
      showDeniedGuidance: false,
    });
    // even when granted, turning everything off means unsubscribe, not subscribe
    expect(decideSaveAction({ permission: "granted", anyEnabled: false }).unsubscribe).toBe(true);
  });

  it("is a no-op when notifications are unsupported", () => {
    expect(decideSaveAction({ permission: "unsupported", anyEnabled: true })).toEqual({
      requestPermission: false,
      subscribe: false,
      unsubscribe: false,
      showDeniedGuidance: false,
    });
  });
});

describe("notificationStatus — the effective, user-facing state", () => {
  it("is 'on' only when granted and a type is wanted", () => {
    expect(notificationStatus({ permission: "granted", enabled: true })).toBe("on");
  });

  it("is 'off' when granted but every type is disabled (muted, not blocked)", () => {
    expect(notificationStatus({ permission: "granted", enabled: false })).toBe("off");
  });

  it("is 'blocked' when denied while a type is still wanted", () => {
    expect(notificationStatus({ permission: "denied", enabled: true })).toBe("blocked");
  });

  it("is 'off' when denied but no type is wanted (no nagging)", () => {
    expect(notificationStatus({ permission: "denied", enabled: false })).toBe("off");
  });

  it("is 'off' for an undecided client (never asked)", () => {
    expect(notificationStatus({ permission: "default", enabled: true })).toBe("off");
  });

  it("is 'unsupported' regardless of intent when there's no Notification API", () => {
    expect(notificationStatus({ permission: "unsupported", enabled: true })).toBe("unsupported");
  });

  it("defaults platform to 'ready' so existing callers are unaffected", () => {
    expect(notificationStatus({ permission: "granted", enabled: true })).toBe("on");
  });

  it("is 'needs-install' on an iOS tab, overriding the OS permission", () => {
    // iOS tab: permission is 'unsupported'/'default', but the real fix is install.
    expect(
      notificationStatus({ permission: "unsupported", enabled: true, platform: "needs-install" })
    ).toBe("needs-install");
    expect(
      notificationStatus({ permission: "default", enabled: false, platform: "needs-install" })
    ).toBe("needs-install");
  });

  it("is 'unsupported' when the platform can't do push at all", () => {
    expect(
      notificationStatus({ permission: "default", enabled: true, platform: "unsupported" })
    ).toBe("unsupported");
  });

  it("still reflects on/off/blocked when the platform is 'ready'", () => {
    expect(notificationStatus({ permission: "granted", enabled: true, platform: "ready" })).toBe("on");
    expect(notificationStatus({ permission: "denied", enabled: true, platform: "ready" })).toBe("blocked");
  });
});
