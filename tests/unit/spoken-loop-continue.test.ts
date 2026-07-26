import { describe, it, expect } from "vitest";
import { shouldContinueSpokenLoop } from "@/hooks/useSpokenScroll";

// The rAF loop must keep animating while playback advances the highlight, while the
// scrubber is dragged, or while a nudge is still easing — and STOP otherwise, so a
// docked-but-paused passage doesn't burn 60fps. (The battery fix: previously the loop
// ran continuously whenever a passage was docked, paused included.)
describe("shouldContinueSpokenLoop", () => {
  it("keeps running while playing", () => {
    expect(shouldContinueSpokenLoop({ playing: true, seeking: false, nudging: false })).toBe(true);
  });

  it("keeps running while dragging the scrubber (seeking), even when paused", () => {
    expect(shouldContinueSpokenLoop({ playing: false, seeking: true, nudging: false })).toBe(true);
  });

  it("keeps running while a nudge is still easing, even when paused", () => {
    expect(shouldContinueSpokenLoop({ playing: false, seeking: false, nudging: true })).toBe(true);
  });

  it("STOPS when paused, not seeking, and settled (the idle case)", () => {
    expect(shouldContinueSpokenLoop({ playing: false, seeking: false, nudging: false })).toBe(false);
  });
});
