import { describe, it, expect } from "vitest";
import {
  listenProgress,
  listenedFraction,
  formatListen,
  formatListenAccessible,
} from "@/lib/listen-progress";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import { planReading } from "@/lib/plan-reading";
import type { PlaybackMark } from "@/lib/playback-progress";

// A passage of many equal-length paragraphs, each three long sentences that clear
// the short-chunk floor. Equal blocks make the cumulative spoken weight up to
// paragraph k roughly (k+1)/N of the whole, so a resume mark at the end of a
// paragraph maps to a predictable fraction — the estimate {x} is derived from
// exactly this (planReading weights), the reader's own model.
const PARA =
  "The old keeper climbed the long spiral staircase every single evening as the sun sank slowly below the distant horizon and the cold sea went dark. " +
  "He had faithfully tended this solitary light for well over forty long years, and the steady rhythm of the ritual lived deep within his weathered bones. " +
  "Each deliberate and careful step upward was a small and stubborn prayer that he quietly offered up against the vast gathering darkness pressing in.";
const N_PARAS = 20;
const BODY = Array(N_PARAS).fill(PARA).join("\n\n");
const TOTAL = listenMinutes(countWords(BODY));

// The last (segment, chunk) index in the plan — a mark here means "finished".
function lastMark(markdown: string): PlaybackMark {
  const segs = planReading(markdown);
  const seg = segs.length - 1;
  return { seg, sentence: segs[seg].weights.length - 1 };
}

describe("listenedFraction", () => {
  it("is 0 for no mark", () => {
    expect(listenedFraction(BODY, null)).toBe(0);
  });

  it("is ~1 at the very last sentence", () => {
    expect(listenedFraction(BODY, lastMark(BODY))).toBeCloseTo(1, 2);
  });

  it("is ~half at the midpoint paragraph", () => {
    const segs = planReading(BODY);
    const mid = Math.floor(segs.length / 2) - 1; // end of the first half
    const f = listenedFraction(BODY, { seg: mid, sentence: segs[mid].weights.length - 1 });
    expect(f).toBeGreaterThan(0.4);
    expect(f).toBeLessThan(0.6);
  });

  it("increases monotonically as the mark advances", () => {
    const a = listenedFraction(BODY, { seg: 2, sentence: 0 });
    const b = listenedFraction(BODY, { seg: 10, sentence: 0 });
    const c = listenedFraction(BODY, { seg: 18, sentence: 0 });
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
  });

  it("never exceeds 1 for a mark past the end (content edited down)", () => {
    expect(listenedFraction(BODY, { seg: 999, sentence: 999 })).toBeLessThanOrEqual(1);
  });
});

describe("listenProgress", () => {
  it("reports total minutes and no progress when unstarted", () => {
    const p = listenProgress(BODY, null);
    expect(p.total).toBe(TOTAL);
    expect(p.listened).toBeNull();
  });

  it("treats the very start (0,0) as not started", () => {
    // hasResumePoint is false at (0,0) — a barely-begun passage still reads plain.
    expect(listenProgress(BODY, { seg: 0, sentence: 0 }).listened).toBeNull();
  });

  it("reads x = n once the passage is finished", () => {
    const p = listenProgress(BODY, lastMark(BODY));
    expect(p.listened).toBe(p.total);
  });

  it("reports a mid value strictly between 1 and n while in progress", () => {
    const segs = planReading(BODY);
    const mid = Math.floor(segs.length / 2) - 1;
    const p = listenProgress(BODY, { seg: mid, sentence: segs[mid].weights.length - 1 });
    expect(p.listened).not.toBeNull();
    expect(p.listened!).toBeGreaterThanOrEqual(1);
    expect(p.listened!).toBeLessThanOrEqual(p.total);
    // ~half of a 6-min passage.
    expect(p.listened!).toBeGreaterThan(TOTAL * 0.3);
    expect(p.listened!).toBeLessThan(TOTAL * 0.7);
  });

  it("floors in-progress to at least 1 minute (never 0/n once started)", () => {
    // A tiny amount of progress on a long passage still shows 1, not 0.
    const p = listenProgress(BODY, { seg: 1, sentence: 0 });
    expect(p.listened).toBeGreaterThanOrEqual(1);
  });
});

describe("formatListen", () => {
  it("shows plain total when unstarted", () => {
    expect(formatListen({ total: 5, listened: null })).toBe("5 min listen");
  });

  it("shows x/n when in progress", () => {
    expect(formatListen({ total: 5, listened: 2 })).toBe("2/5 min listen");
  });
});

describe("formatListenAccessible", () => {
  it("spells out minutes for a screen reader when unstarted", () => {
    expect(formatListenAccessible({ total: 5, listened: null })).toBe("5 minute listen");
  });

  it("says 'x of n' for a screen reader when in progress", () => {
    expect(formatListenAccessible({ total: 5, listened: 2 })).toBe("2 of 5 minute listen");
  });
});
