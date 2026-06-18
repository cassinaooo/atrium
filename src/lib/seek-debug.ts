// On-device seek tracing for sentence-seek timing bugs that throw NOTHING (so
// Sentry never sees them) and can't be reproduced in CI. Keeps a small ring buffer
// at `window.__seekLog` you can read on a phone: reproduce, then
// `copy(window.__seekLog)` in the console. `localStorage.seekDebug = '1'` also
// echoes each record live.
//
// This is the ONLY place the clicked sentence TEXT is recorded — the queryable
// Sentry logs (trackEvent "seek.*") deliberately omit it and carry only indices /
// timings / the clip hash. The `clip` hash is segments[seg].audioVersion, which is
// content-addressed and EQUALS the Supabase Storage object key
// (snippet-audio/<hash>.m4a) — so a record points straight at the exact clip to
// pull and verify against its waveform (scripts/audio-boundaries.mjs).

export interface SeekRecord {
  kind: "tap" | "immediate" | "deferred" | "resolved" | "timeout" | "scrub-touch" | "scrub-drag" | "scrub-commit" | "highlight";
  seg: number; // paragraph index
  sentence: number; // sentence index within the paragraph
  source?: "override" | "hold" | "estimate"; // (highlight) what drove the highlight
  frac?: number; // the clicked sentence's START fraction within the clip (0..1) —
  // known AT TAP TIME (from the paragraph's sentence weights) even before the
  // clip's duration is; × duration = the start time in seconds.
  clip?: string; // segments[seg].audioVersion → Supabase Storage object key
  text?: string; // the tapped sentence's text (LOCAL ONLY — never sent to Sentry)
  target?: number; // the computed seek target (s)
  actual?: number; // the <audio> element's currentTime right after (s)
  duration?: number; // per-clip duration at the time (s)
  buffered?: number; // per-clip buffered seconds at the time
  elapsedMs?: number; // ms since the originating tap (for resolved/timeout)
  at?: number; // wall-clock ms (performance.now)
}

const MAX = 100;

type WithLog = typeof globalThis & { __seekLog?: SeekRecord[] };

export function logSeek(rec: SeekRecord): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as WithLog;
  const at = typeof performance !== "undefined" ? performance.now() : 0;
  const full: SeekRecord = { at, ...rec };
  const buf = (w.__seekLog ||= []);
  buf.push(full);
  if (buf.length > MAX) buf.splice(0, buf.length - MAX);
  try {
    if (window.localStorage?.getItem("seekDebug") === "1") {
      console.debug("[seek]", full.kind, full);
    }
  } catch {
    /* localStorage can throw in private mode — never break playback */
  }
}

// Pack the key values into ONE string field for the Sentry log: the MCP
// `search_events` (logs) surfaces STRING attributes only (numeric seg/sentence/
// target/duration aren't returned), so this is what's actually readable when
// replaying a preview/prod seek session. Sentence text is NOT included.
export function seekInfo(rec: {
  seg: number;
  sentence: number;
  phase?: string; // scrubber gesture phase (touch|drag|release), when applicable
  frac?: number;
  target?: number;
  actual?: number; // where playback actually landed after the seek
  duration?: number;
  buffered?: number;
  elapsedMs?: number;
  cached?: boolean; // served from a complete buffer (cache hit) vs a cold stream
  clip?: string;
  pct?: number; // (scrub) % of the seek bar at this point
  bar?: number; // (scrub) the 8px grid-bar index under the seeker at this point
  // TEMPORARY diagnostic (PII): the tapped/highlighted sentence text + whether a
  // sentence span was actually under the tap (`hit=0` ⇒ closest() found none, so the
  // index fell back to 0 / paragraph start — the "tapped a sentence, played from the
  // first" bug). Normally text is kept OUT of Sentry (it lives in window.__seekLog);
  // re-gate behind consent once the tap-mapping gap is understood.
  text?: string;
  hit?: boolean;
}): string {
  const parts = [`seg=${rec.seg}`, `s=${rec.sentence}`];
  if (rec.phase) parts.push(`phase=${rec.phase}`);
  if (rec.pct != null) parts.push(`pct=${rec.pct.toFixed(0)}`);
  if (rec.bar != null) parts.push(`bar=${rec.bar}`);
  if (rec.hit != null) parts.push(`hit=${rec.hit ? 1 : 0}`);
  if (rec.cached != null) parts.push(`cache=${rec.cached ? "hit" : "cold"}`);
  // Always-available start indicator (0..1): where the clicked sentence begins in
  // the clip. × duration = start seconds (also logged as `target` once known).
  if (rec.frac != null) parts.push(`frac=${rec.frac.toFixed(3)}`);
  if (rec.target != null) parts.push(`target=${rec.target.toFixed(1)}`);
  // Where playback ACTUALLY landed after the seek (vs target). actual << target =
  // a clamp (seeked past the buffered region).
  if (rec.actual != null) parts.push(`actual=${rec.actual.toFixed(1)}`);
  if (rec.duration != null) parts.push(`dur=${Math.round(rec.duration)}`);
  if (rec.buffered != null) parts.push(`buf=${Math.round(rec.buffered)}`);
  if (rec.elapsedMs != null) parts.push(`elapsed=${Math.round(rec.elapsedMs)}ms`);
  if (rec.clip) parts.push(`clip=${rec.clip}`);
  // Append LAST (it has spaces): quoted + collapsed + truncated so it can't break
  // the space-separated `key=val` parsing of the rest of the string.
  if (rec.text != null) {
    const t = rec.text.replace(/\s+/g, " ").trim().slice(0, 60).replace(/"/g, "'");
    parts.push(`text="${t}"`);
  }
  return parts.join(" ");
}
