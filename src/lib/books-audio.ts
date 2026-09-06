// Pure helpers for the public book player: pre-rendered clip addressing,
// marker-driven sentence cursor, and the player's session state machine.
// The clip/marker names must match scripts/troye-pipeline/prerender-audio.mjs
// and align-clips.py.

export type BookLang = "enm" | "pt";

export interface BookMarkerSentence {
  i: number;
  /** Clip-relative seconds. */
  start: number;
  end: number;
  score: number;
  /** Char range into the paragraph text (os for enm, t for pt). */
  cs: number;
  ce: number;
}

export interface BookMarkers {
  sentences: BookMarkerSentence[];
  audioSec: number;
  quality: {
    ok: boolean;
    mean_score: number;
    span_coverage: number;
    low_conf_from_index: number | null;
  };
}

function clipId(pageN: number, paraIdx: number): string {
  return `p${String(pageN).padStart(3, "0")}-${paraIdx}`;
}

export function clipUrl(audioBase: string, lang: BookLang, pageN: number, paraIdx: number): string {
  return `${audioBase}/${lang}/${clipId(pageN, paraIdx)}.m4a`;
}

export function markersUrl(audioBase: string, lang: BookLang, pageN: number, paraIdx: number): string {
  return `${audioBase}/${lang}/${clipId(pageN, paraIdx)}.markers.json`;
}

/**
 * The sentence being spoken at clip time `t`. Markers are used AS-IS even when
 * the aligner's confidence gate failed (`quality.ok === false`) — the pt clips
 * fail the English-acoustic-model gate by design (owner's call); positional
 * accuracy is still usually good. Gaps between sentences stick to the previous
 * sentence; times past the last end stick to the last sentence.
 */
export function activeSentenceAt(markers: BookMarkers, t: number): number {
  const ss = markers.sentences;
  if (!ss.length) return 0;
  let active = 0;
  for (const s of ss) {
    if (t >= s.start) active = s.i;
    else break;
  }
  return active;
}

/**
 * Char ranges to highlight in the DISPLAYED paragraph for each marker sentence.
 * pt markers align the displayed text itself (`t`) — ranges map exactly. enm
 * markers align the SPEAKABLE normalization (`os`), whose offsets don't
 * transfer to the diplomatic display text (þͤ→the etc. shift lengths), so the
 * ranges are scaled proportionally and snapped to the nearest whitespace —
 * approximate by design, fine for a reading cursor.
 */
export function displaySentenceRanges(
  markers: BookMarkers,
  displayText: string,
  exact: boolean,
): Array<[number, number]> {
  const ss = markers.sentences;
  if (!ss.length) return [];
  if (exact) return ss.map((s) => [s.cs, Math.min(s.ce, displayText.length)]);

  const alignedLen = ss[ss.length - 1].ce || 1;
  const scale = displayText.length / alignedLen;
  const snap = (pos: number): number => {
    const p = Math.max(0, Math.min(displayText.length, Math.round(pos)));
    // walk to the nearest space so a boundary never lands mid-word
    for (let d = 0; d < 24; d++) {
      if (p - d > 0 && /\s/.test(displayText[p - d])) return p - d + 1;
      if (p + d < displayText.length && /\s/.test(displayText[p + d])) return p + d + 1;
    }
    return p;
  };
  const bounds = [0, ...ss.slice(1).map((s) => snap(s.cs * scale)), displayText.length];
  const out: Array<[number, number]> = [];
  for (let i = 0; i < ss.length; i++) {
    const a = bounds[i];
    const b = Math.max(a, bounds[i + 1]);
    out.push([a, b]);
  }
  return out;
}

// --- Player session state machine (pure) ------------------------------------
// The mount/close/prompt semantics are deliberately in-memory (React state),
// NOT storage: "closed" must survive navigation-free interaction but a reload
// re-arms click-to-play; the login prompt fires once per mount session.

export interface PlayerSessionState {
  /** User hit the close button this session — page stays plain until reload. */
  closed: boolean;
  mounted: boolean;
}

export type PlayerEvent =
  | { type: "tap" }
  | { type: "ended"; endedCount: number; prompted: boolean };

export type PlayerAction = "mount" | "play" | "ignore" | "advance" | "prompt-login";

export function nextPlayerAction(state: PlayerSessionState, ev: PlayerEvent): PlayerAction {
  if (ev.type === "tap") {
    if (state.closed) return "ignore";
    return state.mounted ? "play" : "mount";
  }
  // ended
  if (!ev.prompted && ev.endedCount === 2) return "prompt-login";
  return "advance";
}
