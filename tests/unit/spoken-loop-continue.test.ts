import { describe, it, expect } from "vitest";
import { shouldContinueSpokenLoop } from "@/hooks/useSpokenScroll";

// The rAF loop must keep animating while playback advances the highlight, while the
// scrubber is dragged, while a nudge is easing, and through the transient pending
// states (a tap/resume override, or a staged passage about to play) — and STOP only in
// the steady "paused + settled + nothing pending" state, so a docked-but-paused passage
// doesn't burn 60fps. (Battery fix: it previously ran continuously whenever docked.)
const base = { playing: false, seeking: false, nudging: false, override: false, suppress: false, userIdlePending: false };

describe("shouldContinueSpokenLoop", () => {
  it("keeps running while playing", () => {
    expect(shouldContinueSpokenLoop({ ...base, playing: true })).toBe(true);
  });

  it("keeps running while dragging the scrubber (seeking), even when paused", () => {
    expect(shouldContinueSpokenLoop({ ...base, seeking: true })).toBe(true);
  });

  it("keeps running while a nudge is still easing", () => {
    expect(shouldContinueSpokenLoop({ ...base, nudging: true })).toBe(true);
  });

  it("keeps running while an override is pinned (tap/resume gliding or holding)", () => {
    expect(shouldContinueSpokenLoop({ ...base, override: true })).toBe(true);
  });

  it("keeps running while a passage is STAGED (suppress) — about to play, must nudge on start", () => {
    expect(shouldContinueSpokenLoop({ ...base, suppress: true })).toBe(true);
  });

  it("keeps running while the user-idle suspension is pending (a nudge may be owed when it lapses)", () => {
    expect(shouldContinueSpokenLoop({ ...base, userIdlePending: true })).toBe(true);
  });

  it("STOPS in the steady state: paused, settled, nothing pending (the idle case)", () => {
    expect(shouldContinueSpokenLoop(base)).toBe(false);
  });
});
