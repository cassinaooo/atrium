// "Refining" = the client has REQUESTED render + forced-alignment for a sentence and
// is still waiting on EITHER of them: requested ∧ ¬(rendered ∧ startCertain). Such a
// sentence visibly "breathes" until it is fully rendered AND its start/end are known
// with certainty (a real aligned timestamp), at which point it stabilizes.
//
// This is a PURE function of the sentence's own refinement state — NOT its position
// on screen or in the document — so it can drive a per-span breathing class entirely
// independently of the playback-driven highlight. The "fetching" case (requested,
// no alignment yet) is included by construction: isCertain returns false for it.

export interface RefiningInput {
  /** Segments the client requests + EXPECTS alignment for (the alignment warm set).
   *  Pass [] when alignment is disabled (estimate-only mode) so nothing breathes. */
  requested: number[];
  /** Whether the sentence spans are rendered into the DOM yet (false = pending render). */
  rendered: boolean;
  /** Per-segment sentence count, indexed by segment. */
  counts: number[];
  /** Whether sentence `index` of `segment` has a certain (real, trusted) aligned start. */
  isCertain: (segment: number, index: number) => boolean;
}

// The set of "<segment>:<index>" keys currently refining. Cheap to compute (the
// requested set is small — active + a short warm-ahead window + a pending-seek
// target) and cheap to read in the rAF highlight loop that applies the attribute.
export function refiningSentenceKeys({ requested, rendered, counts, isCertain }: RefiningInput): Set<string> {
  const keys = new Set<string>();
  for (const seg of requested) {
    if (!Number.isInteger(seg) || seg < 0 || seg >= counts.length) continue;
    const n = counts[seg] ?? 0;
    for (let i = 0; i < n; i++) {
      // Refining until BOTH rendered and the start is certain.
      if (!(rendered && isCertain(seg, i))) keys.add(`${seg}:${i}`);
    }
  }
  return keys;
}
