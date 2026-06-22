import { useEffect, useRef } from "react";
import { trackEvent } from "@/lib/telemetry";
import { markerStore } from "@/lib/marker-store";
import { allStartsDerived, TRUST } from "@/lib/marker-trust";
import { emptyMarks, observeMarks, shouldEmit, lagEvent, type LagMarks } from "@/lib/alignment-lag";
import { RUNNING_BUILD_ID } from "@/lib/version-check";

// Emits the per-clip `align.lag` benchmark (see src/lib/alignment-lag.ts): for each
// ENGAGED paragraph (alignment-on only), how long its markers took to become trustworthy
// relative to its audio being ready. Reads milestones off the MarkerStore (the single
// marker seam, post-PR-A) + the player's audio-ready signal; fires ONCE per segment.
// Estimate mode is inert (no marks, no events) — `enabled` gates everything.

const now = (): number => (typeof performance !== "undefined" ? performance.now() : 0);

interface Options {
  enabled: boolean;
  engagedSegments: number[];
  activeSegment: number | null;
  durationFinal: boolean; // the active clip's length is trustworthy → audio is ready
  cached: boolean; // the active clip was a cache hit (vs cold synth)
  markerVersion: number; // bumps on every accepted marker change → re-observe
  exhausted: ReadonlySet<number>; // alignment gave up for these segs
}

export function useAlignmentLag({
  enabled,
  engagedSegments,
  activeSegment,
  durationFinal,
  cached,
  markerVersion,
  exhausted,
}: Options): void {
  const marks = useRef<Map<number, LagMarks>>(new Map());

  // Stamp t0 the instant a segment becomes engaged (its audio + alignment were requested).
  useEffect(() => {
    if (!enabled) return;
    for (const seg of engagedSegments) {
      if (!marks.current.has(seg)) marks.current.set(seg, emptyMarks(now()));
    }
  }, [enabled, engagedSegments]);

  // Observe milestones (audio-ready + the store's trust climb) and emit once per seg.
  useEffect(() => {
    if (!enabled) return;
    const t = now();
    for (const [seg, m] of marks.current) {
      if (m.reported) continue;
      const markers = markerStore.getState().getMarkers(seg);
      const next = observeMarks(m, {
        now: t,
        // Audio is "ready" when this clip is active and its length is trustworthy.
        audioReady: seg === activeSegment && durationFinal,
        // `cached` is the active clip's flag — captured into the marks only at the
        // audio-ready moment (when it's definitively about this seg).
        cached,
        // A real partial start landed (sentence 0 is always derived = clip start, so look ≥1).
        hasPartial: !!markers && markers.startTrust.some((tr, i) => i >= 1 && tr >= TRUST.derived),
        allDerived: !!markers && allStartsDerived(markers),
        isFinal: !!markers && markers.final,
      });
      if (shouldEmit(next, exhausted.has(seg))) {
        next.reported = true;
        // `build` = the running deployment id → filter to ONE preview when several are
        // being tested in parallel (Sentry `release` isn't set in this app).
        trackEvent("align.lag", { ...lagEvent(seg, next, exhausted.has(seg)), build: RUNNING_BUILD_ID });
      }
      marks.current.set(seg, next);
    }
  }, [enabled, activeSegment, durationFinal, cached, markerVersion, exhausted]);
}
