// Per-clip alignment-LAG benchmark (the `align.lag` telemetry event). Answers ONE
// question with data: when a paragraph's audio is ready to play, how long until its
// markers are trustworthy enough to land on? On a cache hit both are ~instant; on a cold
// clip the aligner can't even start until synth finishes, so markers lag audio by many
// seconds. This is the before/after metric for the co-located synth+align work.
//
// All milestones are stamped relative to `t0` = when the paragraph was first ENGAGED
// (active or pending-seek — i.e. when its audio+alignment were requested). The event is
// emitted ONCE per segment (alignment-on only), so estimate mode never emits.

export interface LagMarks {
  t0: number; // engaged (clip requested)
  audio: number | null; // audio ready (clip active + trustworthy length)
  // Was THIS seg's audio a cache hit, captured at its OWN audio-ready moment (when the
  // active-clip `cached` flag is definitively about this seg) — NOT at emit time, where
  // the active clip / its TIME event may be a different seg. Sticky alongside `audio`.
  cachedAtAudio: boolean | null;
  firstPartial: number | null; // first streaming partial start landed
  allDerived: number | null; // every start ≥ derived (scrubber enables / land-anywhere)
  final: number | null; // canonical landed (starts certain)
  reported: boolean;
}

export function emptyMarks(t0: number): LagMarks {
  return { t0, audio: null, cachedAtAudio: null, firstPartial: null, allDerived: null, final: null, reported: false };
}

export interface LagObservation {
  now: number;
  audioReady: boolean; // the clip is active and its length is final
  cached: boolean; // the active clip's cache flag (meaningful only when audioReady)
  hasPartial: boolean; // a real partial start has landed (some sentence i≥1 ≥ derived)
  allDerived: boolean; // allStartsDerived(markers)
  isFinal: boolean; // markers.final (canonical present)
}

// Fold an observation into the marks. Each milestone is sticky — set ONCE, at the first
// `now` it's observed true — so out-of-order or repeated observations never move it.
export function observeMarks(m: LagMarks, o: LagObservation): LagMarks {
  if (m.reported) return m;
  return {
    ...m,
    audio: m.audio ?? (o.audioReady ? o.now : null),
    cachedAtAudio: m.cachedAtAudio ?? (o.audioReady ? o.cached : null),
    firstPartial: m.firstPartial ?? (o.hasPartial ? o.now : null),
    allDerived: m.allDerived ?? (o.allDerived ? o.now : null),
    final: m.final ?? (o.isFinal ? o.now : null),
  };
}

// Ready to emit once the AUDIO anchor is known (else "lag behind audio" is meaningless)
// AND alignment has either reached all-starts-derived or given up (exhausted).
export function shouldEmit(m: LagMarks, exhausted: boolean): boolean {
  if (m.reported || m.audio == null) return false;
  return m.allDerived != null || exhausted;
}

export interface LagEvent {
  seg: number;
  // STRINGS, not booleans: the sentry-logs reader only surfaces string/number attributes,
  // and `cache` is the benchmark's primary grouping dimension (cold-synth vs hit).
  cache: "hit" | "cold";
  outcome: "final" | "derived" | "exhausted"; // how it ended at emit time
  ms_audio: number | null; // audio-ready, relative to engage
  ms_first_partial: number | null;
  ms_all_derived: number | null; // start-known (scrubber-enable), relative to engage
  ms_final: number | null; // canonical, relative to engage
  lag_ms: number | null; // THE headline: all-derived MINUS audio-ready (how far markers lag audio;
  // negative = markers ready BEFORE audio, the cached-alignment happy case)
}

export function lagEvent(seg: number, m: LagMarks, exhausted: boolean): LagEvent {
  const rel = (t: number | null) => (t == null ? null : Math.round(t - m.t0));
  const ms_audio = rel(m.audio);
  const ms_all_derived = rel(m.allDerived);
  return {
    seg,
    // The audio cache state captured at THIS seg's audio-ready moment (see cachedAtAudio).
    cache: m.cachedAtAudio ? "hit" : "cold",
    // Emitted at all-derived (≥ derived everywhere) which may precede the canonical, so
    // distinguish: canonical already in hand (final), derived-only, or gave up (exhausted).
    outcome: m.allDerived == null && exhausted ? "exhausted" : m.final != null ? "final" : "derived",
    ms_audio,
    ms_first_partial: rel(m.firstPartial),
    ms_all_derived,
    ms_final: rel(m.final),
    lag_ms: ms_all_derived != null && ms_audio != null ? ms_all_derived - ms_audio : null,
  };
}
