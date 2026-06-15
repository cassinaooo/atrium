import { describe, it, expect } from "vitest";
import {
  isValidVapidPublicKey,
  pushPlatform,
  type PushPlatformInput,
} from "@/lib/push-platform";

// A real web-push-generated VAPID public key: 65 bytes, base64url, 87 chars.
const VALID_KEY =
  "BE9HhsYS3tAHtbcr72fyO8CM6zES-J-ssPRTj-Uqm2DrqrNEEsSwub5Hh257sriMGj6gnOr5mkx-p0hQX7ZArJc";

describe("isValidVapidPublicKey", () => {
  it("accepts a real 87-char base64url P-256 key", () => {
    expect(VALID_KEY.length).toBe(87); // guard the fixture itself
    expect(isValidVapidPublicKey(VALID_KEY)).toBe(true);
  });

  // This is the exact prod failure: the env var was the literal placeholder.
  it("rejects the placeholder string that broke prod (<PUBLIC_KEY>)", () => {
    expect(isValidVapidPublicKey("<PUBLIC_KEY>")).toBe(false);
  });

  it("rejects null / undefined / empty", () => {
    expect(isValidVapidPublicKey(null)).toBe(false);
    expect(isValidVapidPublicKey(undefined)).toBe(false);
    expect(isValidVapidPublicKey("")).toBe(false);
  });

  it("rejects a value of the wrong length (too short / too long)", () => {
    expect(isValidVapidPublicKey("BABC")).toBe(false);
    expect(isValidVapidPublicKey(VALID_KEY + "AA")).toBe(false);
  });

  it("rejects non-base64url characters (padding, +, /, angle brackets)", () => {
    // 87 chars but with illegal characters for base64url.
    const bad = "=".repeat(87);
    expect(isValidVapidPublicKey(bad)).toBe(false);
    // Inject a non-base64url char while keeping the 87-char length.
    expect(isValidVapidPublicKey(VALID_KEY.slice(0, -1) + "+")).toBe(false);
    expect(isValidVapidPublicKey(VALID_KEY.slice(0, -1) + "/")).toBe(false);
    expect(isValidVapidPublicKey(VALID_KEY.slice(0, -1) + "=")).toBe(false);
  });
});

describe("pushPlatform", () => {
  const base: PushPlatformInput = {
    hasServiceWorker: true,
    hasPushManager: true,
    hasNotification: true,
    isIos: false,
    isStandalone: false,
  };

  it("is 'ready' when SW + PushManager + Notification are all present", () => {
    expect(pushPlatform(base)).toBe("ready");
  });

  it("is 'needs-install' on an iOS Safari TAB (APIs absent, not standalone)", () => {
    expect(
      pushPlatform({
        hasServiceWorker: true,
        hasPushManager: false,
        hasNotification: false,
        isIos: true,
        isStandalone: false,
      })
    ).toBe("needs-install");
  });

  it("is 'ready' for an installed iOS PWA (standalone, APIs present)", () => {
    expect(pushPlatform({ ...base, isIos: true, isStandalone: true })).toBe("ready");
  });

  it("is 'unsupported' on a non-iOS browser missing the Push API", () => {
    expect(
      pushPlatform({ ...base, hasPushManager: false, hasNotification: false })
    ).toBe("unsupported");
  });

  it("does not claim 'needs-install' for an iOS PWA that is already standalone but mid-load missing an API", () => {
    // standalone iOS without PushManager is genuinely unsupported, not installable.
    expect(
      pushPlatform({ ...base, hasPushManager: false, isIos: true, isStandalone: true })
    ).toBe("unsupported");
  });
});
