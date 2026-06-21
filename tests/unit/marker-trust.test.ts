import { describe, it, expect } from "vitest";
import {
  deriveSegMarkers,
  markerTrust,
  allStartsDerived,
  pulsingSentences,
  TRUST,
} from "@/lib/marker-trust";
import type { Alignment, AlignedSentence } from "@/lib/alignment";

// Build an Alignment from per-sentence [start,end] (null = no real time). `partial`
// mirrors the streaming row contract: quality is hard-coded ok (quality-blind), and
// audio_sec is the synth-SO-FAR length (NOT the clip total — the seg-82 case).
function align(
  starts: (number | null)[],
  ends: (number | null)[],
  audioSec: number,
  quality?: Partial<Alignment["quality"]>
): Alignment {
  const sentences: AlignedSentence[] = starts.map((s, i) => ({
    i,
    start: s,
    end: ends[i],
    score: s == null ? null : 1,
  }));
  return {
    aligner_version: 1,
    audio_sec: audioSec,
    sentences,
    words: [],
    quality: { ok: true, low_conf_from_index: null, mean_score: 1, span_coverage: 1, ...quality },
  };
}

// Char-estimate base weights for a 4-sentence clip (the floor).
const base = [150, 200, 180, 120];

describe("deriveSegMarkers — estimate only (no alignment)", () => {
  it("sentence 0 is derived (clip start = 0); the rest are estimate; weights = base", () => {
    const m = deriveSegMarkers({ baseWeights: base });
    expect(m.startTrust).toEqual([TRUST.derived, TRUST.estimate, TRUST.estimate, TRUST.estimate]);
    expect(m.weights).toEqual(base);
    expect(m.final).toBe(false);
    expect(allStartsDerived(m)).toBe(false);
    expect(pulsingSentences(m)).toEqual([1, 2, 3]); // pulse everything still on the estimate
  });
});

describe("deriveSegMarkers — streaming partial (done=false)", () => {
  it("finalized prefix + one-past (derived from prev end) climb to derived; NEVER startCertain", () => {
    // First two sentences finalized; clip total unknown (audio_sec = synth-so-far).
    const partial = align([0, 6.2, null, null], [6.0, 12.4, null, null], 12.4);
    const m = deriveSegMarkers({ baseWeights: base, partial });
    // 0,1 have real starts → derived; 2 derives from sentence-1's known end → derived; 3 estimate.
    expect(m.startTrust).toEqual([TRUST.derived, TRUST.derived, TRUST.derived, TRUST.estimate]);
    // A partial is quality-blind — it must NOT reach startCertain (audio-gate safety).
    expect(m.startTrust.every((t) => t < TRUST.startCertain)).toBe(true);
    expect(m.final).toBe(false);
    expect(pulsingSentences(m)).toEqual([3]);
  });

  it("PRESERVES the seg-82 fix: a partial's tail keeps its char-estimate WIDTH", () => {
    // audio_sec (12.4) ≪ true clip length → alignedWeights keeps the tail on base weights,
    // so the duration denominator stays ~true and the last sentence can't flash. deriveSegMarkers
    // must delegate to alignedWeights (not a start-only ladder), so the tail equals base.
    const partial = align([0, 6.2, null, null], [6.0, 12.4, null, null], 12.4);
    const m = deriveSegMarkers({ baseWeights: base, partial });
    expect(m.weights.length).toBe(base.length);
    expect(m.weights[2]).toBeCloseTo(base[2], 5);
    expect(m.weights[3]).toBeCloseTo(base[3], 5);
  });
});

describe("deriveSegMarkers — canonical object (a 200 from /align)", () => {
  it("full-quality canonical → every start certain; final; scrubber enabled", () => {
    const canonical = align([0, 6, 13, 19], [6, 13, 19, 25], 25);
    const m = deriveSegMarkers({ baseWeights: base, canonical });
    expect(m.startTrust).toEqual([TRUST.startCertain, TRUST.startCertain, TRUST.startCertain, TRUST.startCertain]);
    expect(m.final).toBe(true);
    expect(allStartsDerived(m)).toBe(true);
    expect(pulsingSentences(m)).toEqual([]); // nothing pulses once canonical lands
    expect(markerTrust(m, 0)).toBe(TRUST.bothCertain); // start+end both certain
  });

  it("low_conf_from_index gate: trusted prefix is certain, low-conf tail falls to derived (not certain)", () => {
    // TTS tail-truncation: only sentences < 2 are trustworthy.
    const canonical = align([0, 6, 13, 19], [6, 13, 19, 25], 25, { ok: false, low_conf_from_index: 2 });
    const m = deriveSegMarkers({ baseWeights: base, canonical });
    expect(m.startTrust[0]).toBe(TRUST.startCertain);
    expect(m.startTrust[1]).toBe(TRUST.startCertain);
    // Past the boundary: a real number exists but is untrusted — the audio gate must NOT
    // start there, so it's `derived` (settled, won't move), never `startCertain`.
    expect(m.startTrust[2]).toBe(TRUST.derived);
    expect(m.startTrust[3]).toBe(TRUST.derived);
    expect(m.final).toBe(true);
    expect(allStartsDerived(m)).toBe(true); // canonical is final → scrubber enables
    expect(pulsingSentences(m)).toEqual([]);
  });

  it("canonical is preferred over a stale partial for the trusted region", () => {
    const partial = align([0, 6.2, null, null], [6.0, 12.4, null, null], 12.4);
    const canonical = align([0, 6, 13, 19], [6, 13, 19, 25], 25);
    const m = deriveSegMarkers({ baseWeights: base, canonical, partial });
    expect(m.startTrust.every((t) => t === TRUST.startCertain)).toBe(true);
  });
});

describe("trust predicates", () => {
  it("markerTrust returns estimate out of range", () => {
    const m = deriveSegMarkers({ baseWeights: base });
    expect(markerTrust(m, -1)).toBe(TRUST.estimate);
    expect(markerTrust(m, 99)).toBe(TRUST.estimate);
  });
});
