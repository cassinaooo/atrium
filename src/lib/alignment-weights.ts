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

// The trust boundary K: real times are good for sentences < K. Full paragraph when
// quality.ok; else up to the low-confidence index (0 = nothing trustworthy).
// Shared by alignedWeights and sentenceStartCertain so the highlight/seek weights
// and the audio-certainty gate agree on exactly which sentences are "known".
function trustBoundary(alignment: Alignment): number {
  return alignment.quality.ok ? alignment.sentences.length : alignment.quality.low_conf_from_index ?? 0;
}

// Do we know, WITH CERTAINTY, where sentence `index` starts? True only when an
// alignment is present AND this sentence is inside the trusted region AND it has a
// real (non-null) start timestamp. Drives the audio-start gate (don't begin playing
// a sentence from an ESTIMATED position) and the "refining" breathe state (a sentence
// keeps breathing until its start/end are known). Mirrors alignedWeights' K so the
// gate never disagrees with the weights the highlight/scrubber use.
export function sentenceStartCertain(alignment: Alignment | null | undefined, index: number): boolean {
  if (!alignment) return false;
  const sents = alignment.sentences;
  if (index < 0 || index >= sents.length) return false;
  if (index >= trustBoundary(alignment)) return false;
  return sents[index].start != null;
}

export function alignedWeights(baseWeights: number[], alignment: Alignment): number[] | null {
  const n = baseWeights.length;
  const sents = alignment.sentences;
  // Single source means the counts already match; guard anyway (never mis-highlight).
  if (sents.length !== n) return null;
  const audioSec = alignment.audio_sec;
  if (!Number.isFinite(audioSec) || audioSec <= 0) return null;

  const starts = sents.map((s) => s.start);

  // Boundary at which we stop trusting real times (shared with sentenceStartCertain).
  let K = trustBoundary(alignment);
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
    if (tailSec <= EPS) {
      // No real audio budget left for the tail. This is the STREAMING-PARTIAL case:
      // `audio_sec` is only the synthesized-SO-FAR length, so it ends right at the
      // trusted prefix. Distributing 0 across the tail would collapse every tail
      // sentence to ~0 width — pushing them all to fraction ~1 AND shrinking the
      // highlight's duration denominator (sum of weights) to ~audio_sec, so a
      // playhead past audio_sec makes progress clamp to 1 and the LAST sentence
      // flashes (the seg-82 bug) until the canonical alignment lands. Keep the tail
      // on its full CHAR estimate instead: base weights are already in the same
      // (seconds × CHARS_PER_SEC) units as the prefix, so the paragraph spans ~its
      // true length. (Also strictly better than the old EPS-collapse for a genuine
      // full alignment whose trusted region ends in a null/no-word sentence.)
      for (let k = K; k < n; k++) out[k] = Math.max(EPS, baseWeights[k]);
    } else {
      const tailBase = baseWeights.slice(K);
      const sumTail = tailBase.reduce((a, b) => a + b, 0) || 1;
      for (let k = K; k < n; k++) {
        out[k] = Math.max(EPS, (baseWeights[k] / sumTail) * tailSec) * CHARS_PER_SEC;
      }
    }
  }

  return out;
}
