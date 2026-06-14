// Pure math for the continuous "follow the spoken sentence" auto-scroll.
//
// The scroll is NOT a per-sentence scrollIntoView jump. Each animation frame we
// compute a target scroll position and ease the current position toward it, so
// the view glides continuously as speech advances (and as the intra-sentence
// fraction creeps the target between consecutive sentences). Kept separate from
// the DOM/rAF wiring so the easing + anchoring is unit-testable.

export interface FollowTargetInput {
  activeTop: number; // document-space top of the active sentence
  nextTop: number | null; // document-space top of the next sentence (null at the end)
  fraction: number; // 0..1 progress through the active sentence
  anchorPx: number; // desired distance from the top of the viewport
}

// Where the scroll container should be so the spoken line sits `anchorPx` from
// the top. Interpolating toward the next sentence by `fraction` keeps the target
// moving smoothly within a sentence, not just at sentence boundaries.
export function followTarget({ activeTop, nextTop, fraction, anchorPx }: FollowTargetInput): number {
  const f = Math.min(1, Math.max(0, fraction));
  const top = nextTop == null ? activeTop : activeTop + (nextTop - activeTop) * f;
  return top - anchorPx;
}

// Fallback speaking rate. Streamed (cache-miss) clips have NO known duration
// until fully buffered (per-clip duration is NaN), which would freeze the
// sentence estimate at sentence 0; estimating the paragraph's length in seconds
// from its character count keeps the highlight advancing, and the real duration
// takes over the instant it's known.
const CHARS_PER_SEC = 15;

// Real per-clip duration when the audio reports a finite one; otherwise estimate
// from the paragraph's character count (sum of its sentence weights) so a
// length-less streamed clip still advances. Returns 0 only for empty input.
export function effectiveDuration(realDuration: number, weights: number[]): number {
  if (realDuration > 0 && Number.isFinite(realDuration)) return realDuration;
  const chars = weights.reduce((a, b) => a + b, 0);
  return chars > 0 ? chars / CHARS_PER_SEC : 0;
}

// Frame-rate-independent exponential approach toward `target`. `tauMs` is the
// time constant: larger = lazier/smoother, smaller = snappier. dt<=0 is a no-op;
// tau<=0 snaps (used for prefers-reduced-motion).
export function easeStep(current: number, target: number, dtMs: number, tauMs: number): number {
  if (!(dtMs > 0)) return current;
  if (!(tauMs > 0)) return target;
  const k = 1 - Math.exp(-dtMs / tauMs);
  return current + (target - current) * k;
}
