// Pure helpers for sentence-level seeking. The reading view turns "which sentence"
// into "what playback time" the same way: the sentence's start FRACTION
// (length-weighted, from sentence-split) times the clip's TRUE duration. Accuracy
// depends entirely on that duration being real — see fmp4-duration.ts /the
// X-Audio-Duration header — NOT a buffering-progress guess, which reads short and
// collapses the target toward the paragraph start.

import { sentenceStartFraction, sentenceStartFractions } from "./sentence-split";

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

// The clip's sentence-start times (s), ascending — the scrubber's snap points
// ("chapter stops": the seeker moves in sentence chunks). Always begins at 0.
// Empty when the duration isn't usable yet.
export function sentenceSnapSeconds(weights: number[], clipDuration: number): number[] {
  if (!Number.isFinite(clipDuration) || clipDuration <= 0) return [];
  return sentenceStartFractions(weights).map((f) => f * clipDuration);
}

// The sentence index whose snap point is nearest to `seconds` (drives the
// drag-preview highlight + the snapped seek). -1 when there are no snaps. Picks
// the lower index on a tie for stable behavior at exact midpoints.
export function nearestSnapIndex(snaps: number[], seconds: number): number {
  if (snaps.length === 0) return -1;
  let bestI = 0;
  let bestD = Math.abs(snaps[0] - seconds);
  for (let i = 1; i < snaps.length; i++) {
    const d = Math.abs(snaps[i] - seconds);
    if (d < bestD) {
      bestI = i;
      bestD = d;
    }
  }
  return bestI;
}

// The snap point (s) nearest to `seconds`; returns `seconds` unchanged when there
// are no snaps.
export function nearestSnap(snaps: number[], seconds: number): number {
  const i = nearestSnapIndex(snaps, seconds);
  return i < 0 ? seconds : snaps[i];
}

// Snap with an ASYMMETRIC first interval (owner spec). Each marker owns the half-gap to
// each neighbour (50/50) EXCEPT the seg0↔seg1 interval, where seg0 owns `firstGapBias`
// of the gap (0.75 = 75/25 favouring the clip start) so a tap just past the start still
// lands on sentence 0. `firstGapBias = 0.5` reproduces `nearestSnapIndex` exactly. Pure;
// ties go to the lower index (stable). The scrubber (MiniPlayer) passes 0.75.
export function snapIndexBiased(snaps: number[], seconds: number, firstGapBias = 0.5): number {
  const n = snaps.length;
  if (n === 0) return -1;
  if (n === 1) return 0;
  // Ownership boundary between marker i and i+1: midpoint, biased for the first gap.
  for (let i = 0; i < n - 1; i++) {
    const bias = i === 0 ? firstGapBias : 0.5;
    const boundary = snaps[i] + bias * (snaps[i + 1] - snaps[i]);
    if (seconds <= boundary) return i; // ≤ → ties resolve to the lower index
  }
  return n - 1;
}

// The snap point (s) using `snapIndexBiased`; returns `seconds` unchanged when empty.
export function nearestSnapBiased(snaps: number[], seconds: number, firstGapBias = 0.5): number {
  const i = snapIndexBiased(snaps, seconds, firstGapBias);
  return i < 0 ? seconds : snaps[i];
}

// Classify a finished scrubber gesture as a TAP vs a DRAG — purely for legibility
// (both seek to the released/snapped sentence; see decision: a tap on the bar seeks
// to the tapped point). A deliberate DRAG sweeps the bar across multiple frames AND
// a meaningful distance; everything else is a TAP — a bare grab (the value never
// changed) or a single click-to-jump (the browser moves the thumb to the tap point
// in ONE onChange, so the thumb may have jumped far but the user did not drag).
export type ScrubKind = "tap" | "drag";

export interface ScrubGestureSummary {
  movedPct: number; // greatest |Δ%| of the bar reached, relative to the down point
  dragSamples: number; // how many onDrag updates fired during the gesture
}

export function classifyScrubGesture(
  g: ScrubGestureSummary,
  opts?: { movePctThreshold?: number; minDragSamples?: number }
): ScrubKind {
  const movePctThreshold = opts?.movePctThreshold ?? 3;
  const minDragSamples = opts?.minDragSamples ?? 2;
  return g.dragSamples >= minDragSamples && g.movedPct >= movePctThreshold ? "drag" : "tap";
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
