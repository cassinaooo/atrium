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
