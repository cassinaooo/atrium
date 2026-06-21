import { describe, it, expect } from "vitest";
import { createMarkerStore } from "@/lib/marker-store";
import { TRUST } from "@/lib/marker-trust";
import type { Alignment, AlignedSentence } from "@/lib/alignment";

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

const base = [150, 200, 180, 120];

describe("markerStore — progressive trust folding", () => {
  it("estimate → partial → canonical upgrades trust monotonically, bumping version each step", () => {
    const store = createMarkerStore();
    const v0 = store.getState().version;

    store.getState().setEstimate(0, base);
    expect(store.getState().getMarkers(0)!.startTrust).toEqual([
      TRUST.derived, TRUST.estimate, TRUST.estimate, TRUST.estimate,
    ]);
    const v1 = store.getState().version;
    expect(v1).toBeGreaterThan(v0);

    store.getState().applyPartial(0, align([0, 6.2, null, null], [6, 12.4, null, null], 12.4));
    const afterPartial = store.getState().getMarkers(0)!;
    expect(afterPartial.startTrust).toEqual([TRUST.derived, TRUST.derived, TRUST.derived, TRUST.estimate]);
    expect(afterPartial.final).toBe(false);
    const v2 = store.getState().version;
    expect(v2).toBeGreaterThan(v1);

    store.getState().applyCanonical(0, align([0, 6, 13, 19], [6, 13, 19, 25], 25));
    const afterCanonical = store.getState().getMarkers(0)!;
    expect(afterCanonical.startTrust.every((t) => t === TRUST.startCertain)).toBe(true);
    expect(afterCanonical.final).toBe(true);
    expect(store.getState().version).toBeGreaterThan(v2);
  });

  it("ignores a non-advancing partial (no version churn)", () => {
    const store = createMarkerStore();
    store.getState().setEstimate(0, base);
    store.getState().applyPartial(0, align([0, 6.2, 13, null], [6, 12.4, 19, null], 19)); // 3 finalized
    const v = store.getState().version;
    store.getState().applyPartial(0, align([0, 6.2, null, null], [6, 12.4, null, null], 12.4)); // only 2 — older
    expect(store.getState().version).toBe(v); // ignored
    expect(store.getState().getMarkers(0)!.startTrust[2]).toBe(TRUST.derived); // kept the better one
  });

  it("canonical is sticky: a late partial can't clobber it", () => {
    const store = createMarkerStore();
    store.getState().setEstimate(0, base);
    store.getState().applyCanonical(0, align([0, 6, 13, 19], [6, 13, 19, 25], 25));
    const v = store.getState().version;
    store.getState().applyPartial(0, align([0, null, null, null], [null, null, null, null], 3));
    expect(store.getState().version).toBe(v); // ignored
    expect(store.getState().getMarkers(0)!.startTrust.every((t) => t === TRUST.startCertain)).toBe(true);
  });

  it("transient subscribe fires only on accepted changes (rAF-friendly, no render)", () => {
    const store = createMarkerStore();
    let reads = 0;
    const unsub = store.subscribe(() => reads++);
    store.getState().setEstimate(0, base); // 1
    store.getState().setEstimate(0, base); // no-op (same base) → no fire
    store.getState().applyCanonical(0, align([0, 6, 13, 19], [6, 13, 19, 25], 25)); // 2
    unsub();
    expect(reads).toBe(2);
  });

  it("reset clears all segments", () => {
    const store = createMarkerStore();
    store.getState().setEstimate(0, base);
    store.getState().reset();
    expect(store.getState().getMarkers(0)).toBeUndefined();
  });
});
