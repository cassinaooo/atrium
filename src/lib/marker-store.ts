import { createStore } from "zustand/vanilla";
import type { Alignment } from "./alignment";
import { deriveSegMarkers, type SegMarkers } from "./marker-trust";

// The global, per-passage MarkerStore: one reactive source of progressive-trust markers
// (see marker-trust.ts) that every reading-view surface reads. Built on a Zustand VANILLA
// store so:
//   - the 60 fps rAF highlight loop reads `getMarkers(seg)` via a TRANSIENT subscription
//     (store.subscribe → a plain callback, NOT a React render), and
//   - React components (scrubber, pulsing) subscribe to a selector and re-render only when
//     their slice changes.
// One reading view is mounted at a time, so this is a module singleton reset per passage.
//
// Inputs arrive on three channels and are folded monotonically:
//   setEstimate(seg, baseWeights) — the char-estimate floor (always available up front).
//   applyPartial(seg, alignment)  — a streaming `done=false` row (contributes `derived`).
//   applyCanonical(seg, alignment)— a 200 from /align (sticky; the only `startCertain` source).
// Monotonicity is structural: canonical is sticky and preferred, partials only advance, so
// recomputing markers from the accumulated inputs can never downgrade a trust level.

interface SegState {
  base: number[];
  canonical: Alignment | null;
  partial: Alignment | null;
  markers: SegMarkers;
}

export interface MarkerStoreState {
  segs: Record<number, SegState>;
  // Bumped on every accepted change so transient (rAF) subscribers know to re-read.
  version: number;
  setEstimate: (seg: number, baseWeights: number[]) => void;
  applyPartial: (seg: number, alignment: Alignment) => void;
  applyCanonical: (seg: number, alignment: Alignment) => void;
  /** Drop all markers (call when the reading view switches snippets). */
  reset: () => void;
  getMarkers: (seg: number) => SegMarkers | undefined;
}

// Finalized-sentence count of an alignment (sentences with a real start) — used to keep
// partials monotonic (only replace a partial with one that has finalized at least as much).
function finalizedCount(a: Alignment): number {
  let c = 0;
  for (const s of a.sentences) if (s.start != null) c++;
  return c;
}

function recompute(s: SegState): SegState {
  return { ...s, markers: deriveSegMarkers({ baseWeights: s.base, canonical: s.canonical, partial: s.partial }) };
}

const emptySeg = (base: number[]): SegState =>
  recompute({ base, canonical: null, partial: null, markers: { weights: [], startTrust: [], endTrust: [], final: false } });

export function createMarkerStore() {
  return createStore<MarkerStoreState>((set, get) => ({
    segs: {},
    version: 0,

    setEstimate(seg, baseWeights) {
      const cur = get().segs[seg];
      // No-op if the estimate is already in place (avoid churn / a needless version bump).
      if (cur && sameNums(cur.base, baseWeights)) return;
      const next = recompute({ ...(cur ?? emptySeg(baseWeights)), base: baseWeights });
      set((st) => ({ segs: { ...st.segs, [seg]: next }, version: st.version + 1 }));
    },

    applyPartial(seg, alignment) {
      const cur = get().segs[seg] ?? emptySeg([]);
      // Canonical wins and is final — never let a (late) partial clobber it.
      if (cur.canonical) return;
      // Monotonic: ignore a partial that finalized less than the one we already hold.
      if (cur.partial && finalizedCount(alignment) < finalizedCount(cur.partial)) return;
      const next = recompute({ ...cur, partial: alignment });
      set((st) => ({ segs: { ...st.segs, [seg]: next }, version: st.version + 1 }));
    },

    applyCanonical(seg, alignment) {
      const cur = get().segs[seg] ?? emptySeg([]);
      const next = recompute({ ...cur, canonical: alignment });
      set((st) => ({ segs: { ...st.segs, [seg]: next }, version: st.version + 1 }));
    },

    reset() {
      set((st) => ({ segs: {}, version: st.version + 1 }));
    },

    getMarkers(seg) {
      return get().segs[seg]?.markers;
    },
  }));
}

function sameNums(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export type MarkerStore = ReturnType<typeof createMarkerStore>;

// The module singleton (one reading view at a time). `reset()` clears it per passage.
export const markerStore = createMarkerStore();
