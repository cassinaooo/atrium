import { describe, it, expect } from "vitest";
import { isIos, isIosSafari, installMethod } from "@/lib/install-platform";

// A few representative UA strings.
const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const IOS_CHROME =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.111 Mobile/15E148 Safari/604.1";
const IOS_FACEBOOK =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/450.0]";
const ANDROID_CHROME =
  "Mozilla/5.0 (Linux; Android 14; SM-F956B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36";
const DESKTOP_CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

describe("isIos", () => {
  it("is true for iPhone/iPad Safari + in-app browsers", () => {
    expect(isIos(IOS_SAFARI)).toBe(true);
    expect(isIos(IOS_CHROME)).toBe(true);
    expect(isIos(IOS_FACEBOOK)).toBe(true);
  });
  it("is false for Android and desktop", () => {
    expect(isIos(ANDROID_CHROME)).toBe(false);
    expect(isIos(DESKTOP_CHROME)).toBe(false);
  });
});

describe("isIosSafari", () => {
  it("is true ONLY for real iOS Safari (where Add-to-Home-Screen works)", () => {
    expect(isIosSafari(IOS_SAFARI)).toBe(true);
  });
  it("is false for iOS in-app browsers that cannot install (Chrome-iOS, Facebook)", () => {
    // CriOS/Facebook webviews cannot Add-to-Home-Screen, so we must not show the guide.
    expect(isIosSafari(IOS_CHROME)).toBe(false);
    expect(isIosSafari(IOS_FACEBOOK)).toBe(false);
  });
  it("is false on non-iOS", () => {
    expect(isIosSafari(ANDROID_CHROME)).toBe(false);
    expect(isIosSafari(DESKTOP_CHROME)).toBe(false);
  });
});

describe("installMethod", () => {
  it("is 'none' when already running standalone, regardless of platform", () => {
    expect(
      installMethod({ isStandalone: true, hasDeferredPrompt: true, isIosSafari: false })
    ).toBe("none");
    expect(
      installMethod({ isStandalone: true, hasDeferredPrompt: false, isIosSafari: true })
    ).toBe("none");
  });

  it("is 'native' when a deferred beforeinstallprompt is available (Android/desktop Chromium)", () => {
    expect(
      installMethod({ isStandalone: false, hasDeferredPrompt: true, isIosSafari: false })
    ).toBe("native");
  });

  it("is 'ios-guide' for iOS Safari in a tab with no deferred prompt", () => {
    expect(
      installMethod({ isStandalone: false, hasDeferredPrompt: false, isIosSafari: true })
    ).toBe("ios-guide");
  });

  it("is 'none' when nothing can drive an install (no event, not iOS Safari)", () => {
    expect(
      installMethod({ isStandalone: false, hasDeferredPrompt: false, isIosSafari: false })
    ).toBe("none");
  });
});
