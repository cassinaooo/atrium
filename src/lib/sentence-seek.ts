// Pure helpers for sentence-level seeking. The reading view turns "which sentence"
// into "what playback time" the same way: the sentence's start FRACTION
// (length-weighted, from sentence-split) times the clip's TRUE duration. Accuracy
// depends entirely on that duration being real — see fmp4-duration.ts /the
// X-Audio-Duration header — NOT a buffering-progress guess, which reads short and
// collapses the target toward the paragraph start.

import { sentenceStartFraction } from "./sentence-split";

// Absolute time (s) within a clip at which sentence `index` begins. Returns null
// when the duration isn't usable yet (non-finite / ≤ 0) so callers can DEFER the
// seek instead of jumping to 0 — the "lands at the paragraph start" trap.
export function seekTargetSeconds(
  weights: number[],
  index: number,
  clipDuration: number
): number | null {
  if (!Number.isFinite(clipDuration) || clipDuration <= 0) return null;
  const frac = sentenceStartFraction(weights, index);
  // Clamp inside the clip; never land exactly on the end (would auto-advance).
  return Math.min(Math.max(0, frac * clipDuration), clipDuration);
}

// Deciding WHEN a deferred (cross-paragraph / cold-stream) seek is safe to land.
//
// On a cold cache-miss stream the per-clip duration is NOT final: the engine
// reports a `bufferedEnd`-derived value that GROWS toward the real length, so
// `frac × duration` early in the stream collapses toward the paragraph start (the
// classic "tapped sentence 2, played from sentence 0"). Worse, `buffered >=
// duration` is trivially true the whole time it streams (both track bufferedEnd).
// So we resolve ONLY once the duration has STOPPED GROWING for `durStableMs` AND
// the clip is fully buffered — then `frac × duration` uses the FINAL length.
//
// Pure + tick-driven so it's unit-testable: the caller polls it (~120ms) carrying
// the returned state across ticks; a separate watchdog force-resolves on timeout.

export interface SeekResolveState {
  lastDur: number; // the duration seen on the previous tick
  stableAt: number | null; // timestamp the duration last STOPPED changing
}

export const INITIAL_SEEK_RESOLVE: SeekResolveState = { lastDur: 0, stableAt: null };

const BUFFERED_EPS = 0.2; // treat buffered within 0.2s of duration as "fully buffered"

export function evalSeekResolve(
  prev: SeekResolveState,
  input: { duration: number; buffered: number; now: number; durStableMs?: number }
): { next: SeekResolveState; resolved: boolean } {
  const { duration, buffered, now } = input;
  const durStableMs = input.durStableMs ?? 400;

  // Not a usable duration yet — keep waiting, reset the stability clock.
  if (!Number.isFinite(duration) || duration <= 0) {
    return { next: { lastDur: duration > 0 ? duration : 0, stableAt: null }, resolved: false };
  }

  // Duration grew since last tick → still streaming; restart the stability timer.
  if (duration > prev.lastDur + 1e-3) {
    return { next: { lastDur: duration, stableAt: now }, resolved: false };
  }

  // Duration is steady. Anchor stableAt on the first steady tick.
  const stableAt = prev.stableAt ?? now;
  const next = { lastDur: duration, stableAt };
  const fullyBuffered = buffered + BUFFERED_EPS >= duration;
  const steadyLongEnough = now - stableAt >= durStableMs;
  return { next, resolved: fullyBuffered && steadyLongEnough };
}
