import { describe, it, expect } from "vitest";
import {
  clipUrl,
  markersUrl,
  activeSentenceAt,
  displaySentenceRanges,
  nextPlayerAction,
  type BookMarkers,
} from "@/lib/books-audio";

// Pre-rendered clip addressing: {audioBase}/{lang}/pNNN-K.m4a — one clip per
// printed paragraph per language, markers JSON alongside. The names must match
// what scripts/troye-pipeline/prerender-audio.mjs writes.
describe("clip addressing", () => {
  const base = "https://storage.googleapis.com/reader-app-496702-book-page-images/historyes-of-troye/audio";

  it("builds clip and marker URLs with zero-padded page numbers", () => {
    expect(clipUrl(base, "enm", 4, 0)).toBe(`${base}/enm/p004-0.m4a`);
    expect(clipUrl(base, "pt", 15, 2)).toBe(`${base}/pt/p015-2.m4a`);
    expect(markersUrl(base, "enm", 4, 0)).toBe(`${base}/enm/p004-0.markers.json`);
  });
});

describe("sentence cursor from markers", () => {
  const markers: BookMarkers = {
    audioSec: 10,
    quality: { ok: true, mean_score: 0.8, span_coverage: 0.99, low_conf_from_index: null },
    sentences: [
      { i: 0, start: 0, end: 3.2, score: 0.8, cs: 0, ce: 40 },
      { i: 1, start: 3.4, end: 7.1, score: 0.8, cs: 40, ce: 90 },
      { i: 2, start: 7.3, end: 9.8, score: 0.8, cs: 90, ce: 130 },
    ],
  };

  it("maps playback time to the spoken sentence (gaps stick to the previous one)", () => {
    expect(activeSentenceAt(markers, 0)).toBe(0);
    expect(activeSentenceAt(markers, 3.3)).toBe(0); // inter-sentence gap
    expect(activeSentenceAt(markers, 3.5)).toBe(1);
    expect(activeSentenceAt(markers, 9.9)).toBe(2); // past the last end
  });

  it("uses low-confidence markers as-is (pt clips fail the English acoustic gate by design)", () => {
    const pt = { ...markers, quality: { ...markers.quality, ok: false, low_conf_from_index: 1 } };
    expect(activeSentenceAt(pt, 5)).toBe(1);
  });

  it("maps exact display ranges for pt, proportional word-snapped ranges for enm", () => {
    const ptText = "x".repeat(130);
    expect(displaySentenceRanges(markers, ptText, true)).toEqual([
      [0, 40],
      [40, 90],
      [90, 130],
    ]);

    // The diplomatic display text is longer than the aligned speakable text
    // (þͤ→the etc.): ranges scale and snap to whitespace, cover the whole text,
    // and stay contiguous.
    const display = "aaaa ".repeat(52).trim(); // 259 chars vs alignedLen 130
    const ranges = displaySentenceRanges(markers, display, false);
    expect(ranges).toHaveLength(3);
    expect(ranges[0][0]).toBe(0);
    expect(ranges[2][1]).toBe(display.length);
    for (let i = 1; i < ranges.length; i++) {
      expect(ranges[i][0]).toBe(ranges[i - 1][1]); // contiguous
      // boundary starts right after a space (never mid-word)
      expect(display[ranges[i][0] - 1]).toBe(" ");
    }
    // roughly proportional: second sentence starts ~40/130 of the way in
    expect(Math.abs(ranges[1][0] - (40 / 130) * display.length)).toBeLessThan(15);
  });
});

// The player's session state machine, pure: mounts only on a paragraph tap,
// close disables re-mounting until reload (in-memory, NOT storage — reload
// re-arms by design), and the login prompt fires ONCE after two clips end
// (dismiss keeps playing, never re-prompts).
describe("nextPlayerAction", () => {
  it("mounts on tap, ignores taps after close", () => {
    expect(nextPlayerAction({ closed: false, mounted: false }, { type: "tap" })).toBe("mount");
    expect(nextPlayerAction({ closed: true, mounted: false }, { type: "tap" })).toBe("ignore");
    expect(nextPlayerAction({ closed: false, mounted: true }, { type: "tap" })).toBe("play");
  });

  it("prompts login exactly once, after the second clip ends", () => {
    const s = { closed: false, mounted: true };
    expect(nextPlayerAction(s, { type: "ended", endedCount: 1, prompted: false })).toBe("advance");
    expect(nextPlayerAction(s, { type: "ended", endedCount: 2, prompted: false })).toBe("prompt-login");
    expect(nextPlayerAction(s, { type: "ended", endedCount: 2, prompted: true })).toBe("advance");
    expect(nextPlayerAction(s, { type: "ended", endedCount: 5, prompted: true })).toBe("advance");
  });
});
