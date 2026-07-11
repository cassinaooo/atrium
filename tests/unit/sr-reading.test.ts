import { describe, it, expect } from "vitest";
import {
  paragraphLabel,
  labelTier,
  leadInMs,
  isRealPointer,
  shouldAnnounce,
} from "@/lib/sr-reading";

// Pure helpers behind the passage-screen screen-reader experience. The
// isRealPointer contract is grounded in ON-DEVICE sr.probe data (TalkBack,
// Android Chromium): a TalkBack double-tap presses for 0–1ms (click 3–13ms
// after down) whatever the pointer type — "mouse" on a clickable target
// (round 4), an INJECTED "touch" on the role-less shadows (round 8) — while
// measured human fingers press for 50–150ms and a mouse for tens of ms. So
// press DURATION, not pointer type, separates AT from real.

describe("paragraphLabel", () => {
  it("is FULL for the first announcement (teaches the shape)", () => {
    expect(paragraphLabel(0, 27, "full")).toBe("Paragraph 1 of 27");
    expect(paragraphLabel(13, 27, "full")).toBe("Paragraph 14 of 27");
  });
  it("is TERSE for the second (drops the word 'Paragraph')", () => {
    expect(paragraphLabel(0, 27, "terse")).toBe("1 of 27");
    expect(paragraphLabel(26, 27, "terse")).toBe("27 of 27");
  });
  it("is MINIMAL from the third on (just the number)", () => {
    expect(paragraphLabel(13, 27, "minimal")).toBe("14");
    expect(paragraphLabel(0, 27, "minimal")).toBe("1");
  });
});

describe("labelTier", () => {
  it("progresses full → terse → minimal by announcement count (1-based)", () => {
    expect(labelTier(1)).toBe("full");
    expect(labelTier(2)).toBe("terse");
    expect(labelTier(3)).toBe("minimal");
    expect(labelTier(57)).toBe("minimal");
  });
  // Guards the render's `labelTier(announceCount + 1)` for the initial (count 0)
  // state: every shadow starts FULL before anything has been announced.
  it("treats the pre-announcement count (1) as full", () => {
    expect(labelTier(0 + 1)).toBe("full");
  });
});

describe("leadInMs", () => {
  it("holds ~1.5s while the announcement is long (first two), 1s once minimal", () => {
    expect(leadInMs(1)).toBe(1500); // full
    expect(leadInMs(2)).toBe(1500); // terse
    expect(leadInMs(3)).toBe(1000); // minimal
    expect(leadInMs(40)).toBe(1000);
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

