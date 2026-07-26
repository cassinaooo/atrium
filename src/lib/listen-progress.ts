// "How far through this passage am I?" — turns the per-device resume mark (the
// furthest sentence audio actually reached, from playback-progress) into the
// "{x}/{n} min listen" label shown on the card, in the reading view, and in the
// card's accessible name. {x} is an ESTIMATE (owner-approved): it reuses
// planReading's per-sentence spoken-length weights — the reader's OWN model — so
// no extra state has to be persisted and existing marks light up immediately.

import { planReading } from "./plan-reading";
import { countWords, listenMinutes } from "./snippet-stats";
import { hasResumePoint, type PlaybackMark } from "./playback-progress";

export interface ListenProgress {
  /** Total listen minutes, `{n}` — the same value shown before this feature. */
  total: number;
  /**
   * Minutes listened so far, `{x}`, or `null` when the passage has not been
   * MEANINGFULLY started (no mark, or a mark still at the very start). `null`
   * renders the unchanged plain "{n} min listen".
   */
  listened: number | null;
}

/**
 * Fraction (0..1) of the passage's estimated spoken length reached at `mark`,
 * counting every sentence up to AND INCLUDING the marked one. Pure over the same
 * segmentation the reader plays, so it is faithful without any persisted fraction.
 */
export function listenedFraction(markdown: string, mark: PlaybackMark | null): number {
  if (!mark) return 0;
  const segs = planReading(markdown);
  if (!segs.length) return 0;

  let total = 0;
  for (const s of segs) for (const w of s.weights) total += w;
  if (total <= 0) return 0;

  let done = 0;
  for (let i = 0; i < segs.length; i++) {
    if (i < mark.seg) {
      // A whole earlier paragraph — all of its sentences are behind us.
      for (const w of segs[i].weights) done += w;
    } else if (i === mark.seg) {
      const w = segs[i].weights;
      for (let k = 0; k <= mark.sentence && k < w.length; k++) done += w[k];
      break;
    } else {
      break;
    }
  }
  // A mark past the current content (the passage was edited down) reads as done.
  return Math.min(1, done / total);
}

/**
 * The `{x}` / `{n}` pair for a snippet body + its resume mark. Once started, `{x}`
 * is floored at 1 (a sliver of progress reads "1/n", never "0/n") and capped at
 * `{n}` (a finished passage reads "n/n").
 */
export function listenProgress(markdown: string, mark: PlaybackMark | null): ListenProgress {
  const total = listenMinutes(countWords(markdown));
  if (!hasResumePoint(mark) || total <= 0) return { total, listened: null };
  const listened = Math.min(total, Math.max(1, Math.round(listenedFraction(markdown, mark) * total)));
  return { total, listened };
}

/** The visible label: "{n} min listen" unstarted, "{x}/{n} min listen" in progress. */
export function formatListen(p: ListenProgress): string {
  return p.listened == null ? `${p.total} min listen` : `${p.listened}/${p.total} min listen`;
}

/** The spoken (screen-reader) form: "{n} minute listen" / "{x} of {n} minute listen". */
export function formatListenAccessible(p: ListenProgress): string {
  return p.listened == null
    ? `${p.total} minute listen`
    : `${p.listened} of ${p.total} minute listen`;
}
