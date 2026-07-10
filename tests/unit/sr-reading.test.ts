import { describe, it, expect } from "vitest";
import {
  paragraphLabel,
  isRealPointer,
  shouldAnnounce,
  parseShadowVariant,
} from "@/lib/sr-reading";

// Pure helpers behind the passage-screen screen-reader experience. The
// isRealPointer contract is grounded in ON-DEVICE sr.probe data (TalkBack,
// Android Chromium): a TalkBack double-tap presses for 0–1ms (click 3–13ms
// after down) whatever the pointer type — "mouse" on a clickable target
// (round 4), an INJECTED "touch" on the role-less shadows (round 8) — while
// measured human fingers press for 50–150ms and a mouse for tens of ms. So
// press DURATION, not pointer type, separates AT from real.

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

describe("isRealPointer (device-measured contract, rounds 4+8)", () => {
  it("an AT tap is NOT real regardless of pointer type (~0–13ms down→click)", () => {
    // Round 4 (clickable target): TalkBack dispatches pointerType "mouse".
    expect(isRealPointer({ at: 1000, pointerType: "mouse", upAt: 1001 }, 1001)).toBe(false);
    // Round 8 (role-less shadow target): TalkBack INJECTS a real touch
    // gesture — pointerType "touch", 0–1ms press, click 3–13ms after down.
    expect(isRealPointer({ at: 1000, pointerType: "touch", upAt: 1001 }, 1003)).toBe(false);
    expect(isRealPointer({ at: 1000, pointerType: "touch", upAt: 1001 }, 1013)).toBe(false);
    expect(isRealPointer({ at: 1000, pointerType: "touch", upAt: 1001 }, 1024)).toBe(false);
  });
  it("a human press (≥25ms; measured fingers run 50–150ms) IS real, any type", () => {
    expect(isRealPointer({ at: 1000, pointerType: "touch", upAt: 1114 }, 1118)).toBe(true);
    expect(isRealPointer({ at: 1000, pointerType: "pen", upAt: 1050 }, 1055)).toBe(true);
    expect(isRealPointer({ at: 1000, pointerType: "mouse", upAt: 1080 }, 1081)).toBe(true);
  });
  it("a synthesized click with no fresh pointerUP is NOT real, even after a recent real press", () => {
    // Orca/`el.click()` half a second after tapping some button: a real down
    // exists in the window, but no gesture click arrives 500ms after its up.
    expect(isRealPointer({ at: 1000, pointerType: "mouse", upAt: 1030 }, 1500)).toBe(false);
    // No up recorded at all (down-only ghost) — not a real click either.
    expect(isRealPointer({ at: 1000, pointerType: "touch", upAt: null }, 1100)).toBe(false);
  });
  it("no pointerdown, or one outside the window, is not real (keyboard/AT)", () => {
    expect(isRealPointer(null, 5000)).toBe(false);
    expect(isRealPointer({ at: 1000, pointerType: "touch", upAt: 1120 }, 1800)).toBe(false);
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


describe("shadow-variant A/B parsing", () => {
  it("parses only known variants", () => {
    expect(parseShadowVariant("flat")).toBe("flat");
    expect(parseShadowVariant("img")).toBe("img");
    expect(parseShadowVariant("off")).toBe("off");
    expect(parseShadowVariant("nope")).toBeNull();
    expect(parseShadowVariant(null)).toBeNull();
  });
});
