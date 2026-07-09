import { describe, it, expect } from "vitest";
import {
  paragraphLabel,
  isRealPointer,
  gestureConsumedPause,
  shouldAnnounce,
} from "@/lib/sr-reading";

// Pure helpers behind the passage-screen screen-reader experience. The
// isRealPointer contract is grounded in ON-DEVICE sr.probe data (TalkBack,
// Android Chromium): TalkBack double-tap = pointerType "mouse" with a 0–1ms
// press at the node's exact center; a real finger = pointerType "touch"; a
// real mouse press lasts tens of ms.

describe("paragraphLabel", () => {
  it("is verbose on the first announcement of a session", () => {
    expect(paragraphLabel(0, 27, true)).toBe("Paragraph 1 of 27");
    expect(paragraphLabel(13, 27, true)).toBe("Paragraph 14 of 27");
  });
  it("is terse afterwards (minimize time-to-goal)", () => {
    expect(paragraphLabel(0, 27, false)).toBe("1 of 27");
    expect(paragraphLabel(26, 27, false)).toBe("27 of 27");
  });
});

describe("isRealPointer (device-measured contract)", () => {
  it("touch and pen are always real", () => {
    expect(isRealPointer({ at: 1000, pointerType: "touch" }, 1001)).toBe(true);
    expect(isRealPointer({ at: 1000, pointerType: "pen" }, 1050)).toBe(true);
  });
  it("a TalkBack-shaped click (mouse, ~0–1ms press) is NOT real", () => {
    expect(isRealPointer({ at: 1000, pointerType: "mouse" }, 1000)).toBe(false);
    expect(isRealPointer({ at: 1000, pointerType: "mouse" }, 1001)).toBe(false);
    expect(isRealPointer({ at: 1000, pointerType: "mouse" }, 1024)).toBe(false);
  });
  it("a human mouse press (≥25ms) IS real", () => {
    expect(isRealPointer({ at: 1000, pointerType: "mouse" }, 1025)).toBe(true);
    expect(isRealPointer({ at: 1000, pointerType: "mouse" }, 1120)).toBe(true);
  });
  it("no pointerdown, or one outside the window, is not real (keyboard/AT)", () => {
    expect(isRealPointer(null, 5000)).toBe(false);
    expect(isRealPointer({ at: 1000, pointerType: "touch" }, 1800)).toBe(false);
  });
});

describe("gestureConsumedPause", () => {
  it("consumes the activation when the same gesture's focus already paused this paragraph", () => {
    expect(gestureConsumedPause({ seg: 4, at: 1000 }, 4, 1001)).toBe(true);
    expect(gestureConsumedPause({ seg: 4, at: 1000 }, 4, 1599)).toBe(true);
  });
  it("does not consume for another paragraph, an old pause, or no pause", () => {
    expect(gestureConsumedPause({ seg: 4, at: 1000 }, 5, 1001)).toBe(false);
    expect(gestureConsumedPause({ seg: 4, at: 1000 }, 4, 1600)).toBe(false);
    expect(gestureConsumedPause(null, 4, 1001)).toBe(false);
  });
});

describe("shouldAnnounce (2s leading-edge throttle)", () => {
  it("announces immediately on the first trigger", () => {
    expect(shouldAnnounce(null, 12345)).toBe(true);
  });
  it("suppresses a trigger less than 2s after the last announcement", () => {
    expect(shouldAnnounce(10_000, 11_999)).toBe(false);
  });
  it("announces again once 2s have passed", () => {
    expect(shouldAnnounce(10_000, 12_000)).toBe(true);
    expect(shouldAnnounce(10_000, 15_000)).toBe(true);
  });
});

describe("roledescription A/B variants", () => {
  it("parses only known variants", async () => {
    const { parseRoleDescVariant } = await import("@/lib/sr-reading");
    expect(parseRoleDescVariant("word")).toBe("word");
    expect(parseRoleDescVariant("blank")).toBe("blank");
    expect(parseRoleDescVariant("off")).toBe("off");
    expect(parseRoleDescVariant("nope")).toBeNull();
    expect(parseRoleDescVariant(null)).toBeNull();
  });
  it("maps variants to the attribute value", async () => {
    const { roleDescriptionAttr } = await import("@/lib/sr-reading");
    expect(roleDescriptionAttr("word")).toBe("paragraph");
    expect(roleDescriptionAttr("blank")).toBe(" ");
    expect(roleDescriptionAttr("off")).toBeUndefined();
  });
});
