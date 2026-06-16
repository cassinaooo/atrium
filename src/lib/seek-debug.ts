// Lightweight, always-available seek trace for debugging sentence-seek timing on
// a real device — independent of Sentry (which is a no-op without a DSN, and whose
// breadcrumbs only surface attached to a captured event). Each tap/resolve appends
// to a ring buffer exposed at `window.__seekLog`, capturing the computed target
// AND the audio element's ACTUAL currentTime, so you can see what sentence was
// clicked and what timestamp the audio jumped to.
//
// To use on device: reproduce the bug, then in devtools run
//   copy(window.__seekLog)            // → clipboard as JSON
// (or `console.table(window.__seekLog)`), and paste it back. Set
//   localStorage.seekDebug = '1'      // then reload
// to also echo each entry to the console live.

export type SeekPhase =
  | "tap" // a sentence was tapped (pre-seek state)
  | "immediate" // had the audio — seeked right away
  | "deferred" // didn't have it — render/pause until ready
  | "resolve" // render finished — seeked to the sentence
  | "timeout" // watchdog gave up
  | "scrub-commit"; // released the player scrubber

export interface SeekDebugEntry {
  ms: number; // performance.now(), rounded
  phase: SeekPhase;
  seg: number; // paragraph index
  sentence: number; // sentence index within the paragraph
  clip?: string; // the paragraph's content-addressed audio hash === Supabase
  // Storage object key `snippet-audio/<clip>.m4a` (download for ground-truth ASR).
  text?: string; // the sentence text (on tap)
  target?: number; // computed seek target (s)
  audio: number | null; // the <audio> element's ACTUAL currentTime when logged (s)
  duration?: number; // per-clip duration the UI had (s)
  buffered?: number; // per-clip buffered seconds the UI had (s)
}

const RING: SeekDebugEntry[] = [];
const MAX = 300;

const r2 = (n: number | undefined): number | undefined =>
  n == null || !Number.isFinite(n) ? undefined : Math.round(n * 1000) / 1000;

export function logSeek(e: Omit<SeekDebugEntry, "ms" | "audio">): void {
  if (typeof window === "undefined") return;
  const el = document.querySelector('[data-testid="player-audio"]') as HTMLAudioElement | null;
  const entry: SeekDebugEntry = {
    ...e,
    text: e.text?.trim().replace(/\s+/g, " ").slice(0, 80),
    target: r2(e.target),
    duration: r2(e.duration),
    buffered: r2(e.buffered),
    ms: Math.round(typeof performance !== "undefined" ? performance.now() : 0),
    audio: el && Number.isFinite(el.currentTime) ? Math.round(el.currentTime * 1000) / 1000 : null,
  };
  RING.push(entry);
  if (RING.length > MAX) RING.shift();
  (window as unknown as { __seekLog: SeekDebugEntry[] }).__seekLog = RING;

  let echo = false;
  try {
    echo = localStorage.getItem("seekDebug") === "1";
  } catch {
    /* localStorage can throw in private mode */
  }
  if (echo) {
    console.info(
      `[seek] ${entry.phase} seg=${entry.seg} s=${entry.sentence}` +
        (entry.target != null ? ` target=${entry.target.toFixed(2)}` : "") +
        (entry.audio != null ? ` audio=${entry.audio.toFixed(2)}` : "") +
        (entry.duration != null ? ` dur=${entry.duration.toFixed(2)}` : "") +
        (entry.clip ? ` clip=${entry.clip.slice(0, 8)}…` : "") +
        (entry.text ? ` “${entry.text}”` : "")
    );
  }
}
