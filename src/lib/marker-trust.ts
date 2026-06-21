import type { Alignment } from "./alignment";
import { alignedWeights, sentenceStartCertain } from "./alignment-weights";

// The reactive "progressive trust" model for a clip's per-sentence markers (start AND
// end). Every reading-view surface — highlight, pulsing, scrubber, the audio-start gate —
// derives from the BEST available marker and re-derives as confidence climbs. Trust is
// MONOTONIC (a marker never downgrades); the store (marker-store.ts) enforces that by
// keeping the canonical sticky and only advancing partials.
//
//   estimate(0)     char/spokenWeight position only — the data floor.
//   derived(1)      reasonable certainty: a streaming-partial start, OR start ≈ the
//                   previous sentence's END once known (trivial for sentence 0 = clip
//                   start), OR a final canonical that fell back to the estimate (low-conf
//                   tail) — nothing will move it again, so it's no worse than derived.
//   startCertain(2) a REAL aligned start from the CANONICAL object, inside the trust
//                   boundary (`sentenceStartCertain`). A streaming partial is quality-
//                   blind (its `quality.ok` is hard-coded) so it NEVER reaches certain —
//                   only the canonical 200 does. This is what the audio-start gate needs.
//   bothCertain(3)  start AND end certain (end is trivially certain for the last sentence
//                   once the canonical lands → the clip total is known).
//
// CRITICAL (do not "simplify"): the per-sentence trust ladder is a DISPLAY/gate layer ON
// TOP of `alignedWeights` — the weight/denominator engine that encodes the seg-82
// streaming-partial fix (a partial's `audio_sec` is synth-so-far, so the tail keeps its
// char-estimate WIDTH). Marker POSITIONS still come from those weights; this only adds the
// trust dimension. Replacing alignedWeights with a start-only ladder reintroduces seg-82.

export const TRUST = { estimate: 0, derived: 1, startCertain: 2, bothCertain: 3 } as const;
export type Trust = (typeof TRUST)[keyof typeof TRUST];

export interface SegMarkers {
  // Display weights (alignedWeights output of the best object, else the char estimate
  // floor). Marker fractions = sentenceStartFractions(weights); the highlight maps
  // currentTime → active sentence with activeSentence(weights, progress).
  weights: number[];
  startTrust: Trust[]; // per-sentence start trust (gate / pulse / scrubber / snap signal)
  endTrust: Trust[]; // per-sentence end trust
  // The CANONICAL object is in hand: the clip total is final and nothing will shift again
  // (drives reading-settle #128 `ready`). A streaming partial does NOT make this true.
  final: boolean;
}

export interface SegInputs {
  baseWeights: number[]; // the char estimate (the floor); its length defines sentence count n
  canonical?: Alignment | null; // a 200 from /align — the ONLY thing that yields startCertain
  partial?: Alignment | null; // latest streaming partial — contributes `derived` only
}

const startKnownIn = (a: Alignment | null, i: number): boolean =>
  !!a && i >= 0 && i < a.sentences.length && a.sentences[i]?.start != null;
const endKnownIn = (a: Alignment | null, i: number): boolean =>
  !!a && i >= 0 && i < a.sentences.length && a.sentences[i]?.end != null;

export function deriveSegMarkers({ baseWeights, canonical = null, partial = null }: SegInputs): SegMarkers {
  const n = baseWeights.length;
  const best = canonical ?? partial ?? null;

  // Positions come from alignedWeights (keeps the seg-82 tail/denominator logic) of the
  // BEST object; null (low-conf K=0 / count mismatch / no object) → the char-estimate floor.
  const weights = (best ? alignedWeights(baseWeights, best) : null) ?? baseWeights.slice();

  const startTrust = new Array<Trust>(n).fill(TRUST.estimate);
  for (let i = 0; i < n; i++) {
    if (canonical) {
      // Canonical is FINAL: every sentence is at least `derived` (the estimate it falls
      // back to past the trust boundary won't move again), and a trusted one is `certain`.
      startTrust[i] = sentenceStartCertain(canonical, i) ? TRUST.startCertain : TRUST.derived;
    } else if (i === 0 || startKnownIn(partial, i) || endKnownIn(partial, i - 1)) {
      // Pre-canonical: sentence 0 = clip start; a finalized partial start; or derivable
      // from the previous sentence's known end. Partial values cap at `derived`.
      startTrust[i] = TRUST.derived;
    }
  }

  const endTrust = new Array<Trust>(n).fill(TRUST.estimate);
  for (let i = 0; i < n; i++) {
    if (i < n - 1) {
      // End of sentence i ≈ start of sentence i+1 (contiguous), capped at startCertain.
      endTrust[i] = Math.min(startTrust[i + 1], TRUST.startCertain) as Trust;
    } else {
      // Last sentence's end = the clip total, known with certainty once the canonical lands.
      endTrust[i] = canonical
        ? TRUST.startCertain
        : startKnownIn(partial, i) || endKnownIn(partial, i)
          ? TRUST.derived
          : TRUST.estimate;
    }
  }

  return { weights, startTrust, endTrust, final: !!canonical };
}

// Combined per-sentence trust (start AND end). bothCertain only when both are certain.
export function markerTrust(m: SegMarkers, i: number): Trust {
  if (i < 0 || i >= m.startTrust.length) return TRUST.estimate;
  return m.startTrust[i] >= TRUST.startCertain && m.endTrust[i] >= TRUST.startCertain
    ? TRUST.bothCertain
    : m.startTrust[i];
}

// The scrubber enables only once EVERY sentence start is at least `derived` (owner spec:
// no half-known marker rows). Empty clip → not enabled.
export function allStartsDerived(m: SegMarkers): boolean {
  return m.startTrust.length > 0 && m.startTrust.every((t) => t >= TRUST.derived);
}

// Sentences still "pulsing" (start below `derived` = pure estimate). The component scopes
// this to the active (+ pending-seek) paragraph; pulsing stops per-sentence as trust climbs
// and stops entirely once the canonical lands (all ≥ derived).
export function pulsingSentences(m: SegMarkers): number[] {
  const out: number[] = [];
  for (let i = 0; i < m.startTrust.length; i++) if (m.startTrust[i] < TRUST.derived) out.push(i);
  return out;
}
