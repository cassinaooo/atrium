import { CHARS_PER_SEC } from "./sentence-split";
import type { Alignment } from "./alignment";

// Turn a paragraph's forced alignment into per-sentence "weights" expressed as
// real DURATIONS (× CHARS_PER_SEC so they're in the same unit as the char
// estimate). Feeding these in place of the char weights makes the EXISTING
// consumers — highlight (useSpokenScroll), scrubber snap points, tap-to-seek — all
// use the real ~16 ms timestamps with NO changes, because each is a pure function
// of the weights: sentence k's start fraction becomes start_k / audio_sec, so
// fraction × clipDuration ≈ the real start time.
//
// Partial trust: `quality.low_conf_from_index = K` (TTS tail-truncation / audio≠
// text) means real times are good for sentences < K and the estimate should drive
// the rest — so we use real durations up to K and distribute the remaining audio
// across the tail by the char estimate. K = 0 (or any unusable input) → return null
// and the caller keeps the pure char estimate for the whole paragraph.

const EPS = 0.0001;

export function alignedWeights(baseWeights: number[], alignment: Alignment): number[] | null {
  const n = baseWeights.length;
  const sents = alignment.sentences;
  // Single source means the counts already match; guard anyway (never mis-highlight).
  if (sents.length !== n) return null;
  const audioSec = alignment.audio_sec;
  if (!Number.isFinite(audioSec) || audioSec <= 0) return null;

  const starts = sents.map((s) => s.start);

  // Boundary at which we stop trusting real times.
  let K = alignment.quality.ok ? n : alignment.quality.low_conf_from_index ?? 0;
  // Also stop at the first null start inside the trusted region (a no-word sentence
  // has no real timing to anchor on).
  for (let k = 0; k < K; k++) {
    if (starts[k] == null) {
      K = k;
      break;
    }
  }
  if (K <= 0) return null; // nothing trustworthy → estimate the whole paragraph

  // Where the trusted region ends in seconds: the first untrusted sentence's start
  // if known, else the clip end.
  const tailStart = K < n && starts[K] != null ? (starts[K] as number) : audioSec;

  const out = new Array<number>(n);
  for (let k = 0; k < K; k++) {
    // Fold any leading silence into sentence 0 so it's "active" from t=0.
    const a = k === 0 ? 0 : (starts[k] as number);
    const b = k + 1 < K ? (starts[k + 1] as number) : tailStart;
    out[k] = Math.max(EPS, b - a) * CHARS_PER_SEC;
  }

  if (K < n) {
    const tailSec = Math.max(0, audioSec - tailStart);
    const tailBase = baseWeights.slice(K);
    const sumTail = tailBase.reduce((a, b) => a + b, 0) || 1;
    for (let k = K; k < n; k++) {
      out[k] = Math.max(EPS, (baseWeights[k] / sumTail) * tailSec) * CHARS_PER_SEC;
    }
  }

  return out;
}
