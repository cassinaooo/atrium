// #128 — "settle" the reading view's scrubber before painting estimated positions.
//
// Problem: a freshly-active cold paragraph used to render scrubber snap-markers and a
// clip-time readout from the CHAR ESTIMATE, then visibly SHIFT them the moment forced
// alignment landed (no loading affordance). The signed-off fix: a paragraph's scrubber
// markers + time readout are WITHHELD (markers hidden, time shows "--:--") until that
// paragraph has SETTLED, then the real values are revealed all-at-once.
//
// "Settled" per the owner's rule:
//   - estimate-only mode (alignment disabled): ALWAYS settled — the estimate is the only
//     data, nothing will shift later, so paint it exactly as before (CI's estimate specs
//     are therefore untouched).
//   - alignment on: settled once the CANONICAL alignment object has landed for the segment
//     (a 200 from /align — the `ready` set). This is all-at-once: a streaming partial keeps
//     growing its certain prefix, so it must NOT count as settled, or the markers would
//     still creep. An unusable canonical (low-confidence → estimate fallback) still counts
//     as ready: it's the final answer, the estimate it falls back to won't shift again.
//   - FALLBACK: if the bounded align poll is EXHAUSTED with no canonical object, reveal the
//     estimate so the UI never hangs in the withheld state.
//
// This governs ONLY what is DRAWN. Audio always plays on the estimate floor — the
// audio-certainty gate (see alignment-weights.ts) is a separate concern and unchanged.
// Pure so the rule is unit-tested directly; the wiring lives in SnippetView/MiniPlayer.
export function paragraphSettled(
  activeSegment: number | null,
  opts: { enabled: boolean; ready: ReadonlySet<number>; exhausted: ReadonlySet<number> }
): boolean {
  if (activeSegment == null) return true; // nothing playing here → nothing to withhold
  if (!opts.enabled) return true; // estimate-only mode: paint as before
  return opts.ready.has(activeSegment) || opts.exhausted.has(activeSegment);
}
