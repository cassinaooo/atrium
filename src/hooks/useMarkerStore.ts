import { useSyncExternalStore } from "react";
import { markerStore, type MarkerStore } from "@/lib/marker-store";
import type { Alignment } from "@/lib/alignment";

// React glue for the global MarkerStore (src/lib/marker-store.ts): the single live,
// monotonic source of progressive-trust markers that the reading view's surfaces
// (highlight weights, scrubber gate/snaps, pulsing) all read. SnippetView FEEDS it from
// the live alignment state and READS derived signals off it; the rAF highlight loop reads
// the weights TRANSIENTLY (no React render) via `weightsAt`.
//
// Estimate mode (alignment off) is byte-for-byte unchanged: only `setEstimate` runs, so a
// segment's markers carry `weights === baseWeights` and every start stays `estimate` — the
// exact values the old inline `alignedWeights`/`deriveSegMarkers` produced with no object.

export interface MarkerFeedInput {
  segments: { weights: number[] }[];
  alignments: Record<number, Alignment>;
  alignReady: ReadonlySet<number>;
  enabled: boolean;
}

// Fold the live alignment state into the store: the char-estimate floor for EVERY segment
// (always), then — alignment-on only — the best object per segment routed exactly as the
// old inline derive did (`alignReady` ⇒ canonical, else partial). The monotonic merge
// (canonical sticky, partials only advance) is the store's job, so re-running this on every
// alignment change can never downgrade a marker. Pure apart from the store writes; the
// store no-ops an unchanged estimate, so repeated calls don't churn the version.
export function feedMarkers(store: MarkerStore, { segments, alignments, alignReady, enabled }: MarkerFeedInput): void {
  const st = store.getState();
  segments.forEach((s, i) => st.setEstimate(i, s.weights));
  if (!enabled) return;
  segments.forEach((_, i) => {
    const a = alignments[i];
    if (!a) return;
    if (alignReady.has(i)) st.applyCanonical(i, a);
    else st.applyPartial(i, a);
  });
}

// Re-render when ANY accepted marker change bumps the store version. A primitive snapshot
// keeps useSyncExternalStore stable (no getSnapshot identity churn); consumers then read
// the specific slice they need from `markerStore.getState()` in a version-keyed useMemo.
export function useMarkerVersion(): number {
  return useSyncExternalStore(
    markerStore.subscribe,
    () => markerStore.getState().version,
    () => 0
  );
}

// The best-available display weights for a segment, read straight from the store (the
// floor estimate until a real object lands). Used both in version-keyed memos and in the
// highlight rAF loop's transient read. Falls back to the passed base when the store has no
// entry yet (first render before the feed effect runs) so positions are never empty.
export function weightsAt(seg: number, base: number[]): number[] {
  return markerStore.getState().getMarkers(seg)?.weights ?? base;
}
