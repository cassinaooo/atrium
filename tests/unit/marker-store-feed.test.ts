import { describe, it, expect } from "vitest";
import { createMarkerStore } from "@/lib/marker-store";
import { TRUST, allStartsDerived } from "@/lib/marker-trust";
import { feedMarkers } from "@/hooks/useMarkerStore";
import type { Alignment, AlignedSentence } from "@/lib/alignment";

// feedMarkers folds SnippetView's live alignment state into the store: the char-estimate
// floor for every segment, then (alignment-on only) the best object per segment routed by
// `alignReady` → canonical vs partial. This pins the routing + the estimate-mode no-op that
// keeps the reading view byte-for-byte unchanged when alignment is off.

function align(starts: (number | null)[], ends: (number | null)[], audioSec: number, lowConf?: number): Alignment {
  const sentences: AlignedSentence[] = starts.map((s, i) => ({ i, start: s, end: ends[i], score: s == null ? null : 1 }));
  return {
    aligner_version: 1,
    audio_sec: audioSec,
    sentences,
    words: [],
    quality: { ok: lowConf == null, low_conf_from_index: lowConf ?? null, mean_score: 1, span_coverage: 1 },
  };
}

const segments = (...weights: number[][]) => weights.map((w) => ({ weights: w }));

describe("feedMarkers — alignment state → MarkerStore", () => {
  it("estimate mode (disabled): only the floor; weights === base, no real-start trust, NOT seekable", () => {
    const store = createMarkerStore();
    feedMarkers(store, {
      segments: segments([150, 200, 180]),
      alignments: { 0: align([0, 6, 12], [6, 12, 18], 18) }, // present, but disabled → ignored
      alignReady: new Set([0]),
      enabled: false,
    });
    const m = store.getState().getMarkers(0)!;
    expect(m.weights).toEqual([150, 200, 180]); // the char estimate, unchanged
    // Sentence 0 is the trivial clip-start (derived); the rest stay pure estimate.
    expect(m.startTrust).toEqual([TRUST.derived, TRUST.estimate, TRUST.estimate]);
    expect(m.final).toBe(false);
    expect(allStartsDerived(m)).toBe(false);
  });

  it("alignment on: a seg in alignReady folds as CANONICAL → all starts certain, seekable, final", () => {
    const store = createMarkerStore();
    feedMarkers(store, {
      segments: segments([150, 200, 180]),
      alignments: { 0: align([0, 6, 13], [6, 13, 20], 20) },
      alignReady: new Set([0]),
      enabled: true,
    });
    const m = store.getState().getMarkers(0)!;
    expect(m.startTrust.every((t) => t === TRUST.startCertain)).toBe(true);
    expect(m.final).toBe(true);
    expect(allStartsDerived(m)).toBe(true);
  });

  it("alignment on: a seg NOT yet ready folds as PARTIAL → finalized prefix is derived, tail estimate, NOT final", () => {
    const store = createMarkerStore();
    feedMarkers(store, {
      segments: segments([150, 200, 180, 120]),
      alignments: { 0: align([0, 6.2, null, null], [6, 12.4, null, null], 12.4) },
      alignReady: new Set(), // streaming partial, canonical not written yet
      enabled: true,
    });
    const m = store.getState().getMarkers(0)!;
    expect(m.startTrust).toEqual([TRUST.derived, TRUST.derived, TRUST.derived, TRUST.estimate]);
    expect(m.final).toBe(false);
    // A partial is quality-blind → it must never reach startCertain.
    expect(m.startTrust.some((t) => t >= TRUST.startCertain)).toBe(false);
  });

  it("routes per-segment independently (one canonical, one partial, one untouched estimate)", () => {
    const store = createMarkerStore();
    feedMarkers(store, {
      segments: segments([100, 100], [100, 100], [100, 100]),
      alignments: {
        0: align([0, 5], [5, 10], 10), // ready → canonical
        1: align([0, null], [null, null], 4), // not ready → partial
      },
      alignReady: new Set([0]),
      enabled: true,
    });
    expect(store.getState().getMarkers(0)!.final).toBe(true); // canonical
    expect(store.getState().getMarkers(1)!.final).toBe(false); // partial
    expect(store.getState().getMarkers(2)!.startTrust).toEqual([TRUST.derived, TRUST.estimate]); // estimate floor only
  });

  it("re-running with an unchanged estimate is a no-op (no version churn → no re-render storm)", () => {
    const store = createMarkerStore();
    const input = { segments: segments([150, 200]), alignments: {}, alignReady: new Set<number>(), enabled: false };
    feedMarkers(store, input);
    const v = store.getState().version;
    feedMarkers(store, input);
    expect(store.getState().version).toBe(v);
  });

  it("monotonic across feeds: once canonical lands a later partial-only feed cannot downgrade it", () => {
    const store = createMarkerStore();
    const segs = segments([100, 100, 100]);
    feedMarkers(store, { segments: segs, alignments: { 0: align([0, 5, 10], [5, 10, 15], 15) }, alignReady: new Set([0]), enabled: true });
    expect(store.getState().getMarkers(0)!.final).toBe(true);
    // A stale partial arrives afterwards (alignReady momentarily missing this seg).
    feedMarkers(store, { segments: segs, alignments: { 0: align([0, null, null], [null, null, null], 3) }, alignReady: new Set(), enabled: true });
    const m = store.getState().getMarkers(0)!;
    expect(m.final).toBe(true); // canonical is sticky
    expect(m.startTrust.every((t) => t === TRUST.startCertain)).toBe(true);
  });
});
