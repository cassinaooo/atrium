import { describe, it, expect } from "vitest";
import { paragraphLabel, isPointerDriven, shouldAnnounce } from "@/lib/sr-reading";

// Pure helpers behind the passage-screen screen-reader experience (see
// docs/screen-reader-experience.md + the validated owner spec):
//  - paragraphLabel: the ONLY thing a SR speaks for a paragraph ("Paragraph
//    {i} of {n}" on the first focus of a session, "{i} of {n}" after — never
//    the passage content; our TTS owns the content).
//  - isPointerDriven: distinguishes a sighted finger tap (recent real
//    pointerdown → sentence-seek) from an AT activation / AT focus (no recent
//    pointerdown → paragraph toggle / pause-on-focus).
//  - shouldAnnounce: 2s leading-edge throttle for the player-state announcer
//    ("rendering"/"fetching") — announce immediately on a state entry unless
//    an announcement already fired <2s ago.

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

describe("isPointerDriven", () => {
  it("true within the window after a real pointerdown", () => {
    expect(isPointerDriven(1000, 1200)).toBe(true);
    expect(isPointerDriven(1000, 1799)).toBe(true);
  });
  it("false with no pointerdown ever, or one too long ago", () => {
    expect(isPointerDriven(null, 5000)).toBe(false);
    expect(isPointerDriven(1000, 1801)).toBe(false);
  });
  it("window is overridable", () => {
    expect(isPointerDriven(0, 999, 1000)).toBe(true);
    expect(isPointerDriven(0, 1000, 1000)).toBe(false);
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
