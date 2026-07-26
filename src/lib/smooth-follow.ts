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

// The reading-view masthead (`.masthead`) paints a soft fade BELOW its box — a
// `::after` gradient this tall (paper → transparent) that eases the boundary into the
// content (both share `--paper`). MIRRORS the `.masthead::after` height in globals.css;
// the two are tied together by tests/unit/masthead-clearance.test.ts so a CSS retune
// forces a matching retune here. The auto-scroll anchor must clear the WHOLE bar — box
// AND fade — or the gradient overlaps the top of the highlighted line.
export const MASTHEAD_GRADIENT_PX = 9;
// Breathing room left between the bottom of the masthead fade and the top of the
// auto-scrolled highlighted sentence, so it always sits fully clear of the gradient.
export const MASTHEAD_CLEARANCE_PX = 5;

// Where to anchor the auto-scrolled sentence, as a distance from the top of the scroll
// viewport: below the masthead BOX bottom (`boxInset`, measured live so safe-area /
// offline-banner offsets are already folded in), then past its fade and the clearance gap.
export function readingScrollAnchor(boxInset: number): number {
  return boxInset + MASTHEAD_GRADIENT_PX + MASTHEAD_CLEARANCE_PX;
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

// Time constant (ms) for the spoken-sentence FOLLOW nudge (useSpokenScroll). Smaller =
// snappier: the view reaches the newly-spoken sentence sooner instead of crawling
// behind the instantly-moved highlight.
//
// Lowered 200 → 110 after frame-by-frame measurement (scripts/scroll-perf, green-glyph
// pixel tracking): the endpoints (trigger latency ~65ms, final anchor) were already
// fine, but at 200 the glide spent ~550ms settling a single per-sentence scroll — most
// of it in the slow exponential TAIL, where the position barely moves. That trailing
// crawl is what reads as the transition "lagging" behind the highlight (and is where
// the near-zero-delta stutter frames cluster). 110ms lands the same glide in ~300ms and
// still eases smoothly — in the same range as SEEK_TAU_MS (100ms), the scrubber-drag
// follow the owner already tuned to feel responsive. NOTE: this easing was byte-for-byte
// identical before and after the #273 battery pass — a deliberate feel improvement, not
// a regression fix (the pass actually made the motion ~10× smoother under CPU load).
export const FOLLOW_TAU_MS = 110;

// Simulate the per-frame easeStep follow to a target `travel` px away and return the
// wall-clock ms to settle within `eps` px, at a fixed frame delta. Pure + deterministic
// so a unit test can tie the transition-responsiveness budget to FOLLOW_TAU_MS (and
// catch a future regression that lets the follow go lazy again).
export function followSettleMs(
  travel: number,
  tauMs: number = FOLLOW_TAU_MS,
  dtMs = 16,
  eps = 1,
  maxMs = 10000
): number {
  let pos = 0;
  let t = 0;
  while (Math.abs(travel - pos) > eps && t < maxMs) {
    pos = easeStep(pos, travel, dtMs, tauMs);
    t += dtMs;
  }
  return t;
}
