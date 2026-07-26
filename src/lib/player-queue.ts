import type { QueueTrack } from "./snippet-audio";

// Serializable player state + transitions, kept separate from the DOM/MSE engine
// so the queue/bounds logic is unit-testable without a real <audio> or MediaSource.

export interface PlayerState {
  tracks: QueueTrack[];
  currentIndex: number;
  isPlaying: boolean;
  // NOTE: the high-frequency `currentTime` playhead is NOT here — it lives in the
  // out-of-React `PlayerClock` store (src/lib/player-clock.ts) so a ~4–8Hz time
  // report never re-renders the reading view. Only the fields below (which change
  // once per clip and DO need a reconcile) stay in reducer state.
  duration: number; // may be 0/NaN until known (streamed audio has no length up front)
  // True once `duration` is the clip's TRUSTWORTHY length (server header / known
  // next boundary / endOfStream), not a provisional live bufferedEnd estimate that
  // can plateau mid-stream. A deferred sentence-seek waits for this before landing.
  durationFinal: boolean;
  // True when the current clip was served from a COMPLETE buffer (cache hit /
  // buffered synth) rather than a cold stream — surfaced in seek telemetry.
  cached: boolean;
  buffered: number; // furthest buffered second
  status: "idle" | "loading" | "ready" | "error";
}

export const initialPlayerState: PlayerState = {
  tracks: [],
  currentIndex: 0,
  isPlaying: false,
  duration: 0,
  durationFinal: false,
  cached: false,
  buffered: 0,
  status: "idle",
};

export type PlayerAction =
  // `play` defaults to true (the normal "play this queue now" path). Pass false to
  // PRIME a queue paused — load it + show the docked player without starting audio
  // (resume-from-last-sentence: the passage is staged at its saved spot, paused).
  | { type: "SET_QUEUE"; tracks: QueueTrack[]; startIndex: number; play?: boolean }
  | { type: "PLAY" }
  | { type: "PAUSE" }
  | { type: "NEXT" }
  | { type: "PREV" }
  | { type: "GO_TO"; index: number }
  // Low-frequency clip metadata (duration/durationFinal/cached) — dispatched by
  // PlayerProvider ONLY when one of these changes (the high-freq playhead goes to
  // the PlayerClock store, not here). Also flips the first-report loading→ready.
  | { type: "META"; duration: number; durationFinal: boolean; cached: boolean }
  | { type: "BUFFERED"; buffered: number }
  | { type: "TRACK_CHANGED"; index: number }
  | { type: "ENDED" }
  | { type: "ERROR" }
  | { type: "CLEAR" };

export const canNext = (s: PlayerState): boolean => s.currentIndex < s.tracks.length - 1;
export const canPrev = (s: PlayerState): boolean => s.currentIndex > 0;

// Reset the per-track playback fields (kept DRY across track transitions). The
// playhead itself is reset separately in the PlayerClock store (PlayerProvider
// resets it when currentIndex changes).
function startTrack(s: PlayerState, index: number): PlayerState {
  return { ...s, currentIndex: index, duration: 0, durationFinal: false, cached: false, buffered: 0, status: "loading", isPlaying: true };
}

export function playerReducer(s: PlayerState, a: PlayerAction): PlayerState {
  switch (a.type) {
    case "SET_QUEUE": {
      if (a.tracks.length === 0) return initialPlayerState;
      const startIndex = Math.max(0, Math.min(a.startIndex, a.tracks.length - 1));
      return { ...initialPlayerState, tracks: a.tracks, currentIndex: startIndex, status: "loading", isPlaying: a.play !== false };
    }
    case "PLAY":
      return s.tracks.length ? { ...s, isPlaying: true } : s;
    case "PAUSE":
      return { ...s, isPlaying: false };
    case "NEXT":
      return canNext(s) ? startTrack(s, s.currentIndex + 1) : s;
    case "PREV":
      return canPrev(s) ? startTrack(s, s.currentIndex - 1) : s;
    case "GO_TO":
      return a.index >= 0 && a.index < s.tracks.length ? startTrack(s, a.index) : s;
    case "META":
      return { ...s, duration: a.duration, durationFinal: a.durationFinal, cached: a.cached, status: s.status === "loading" ? "ready" : s.status };
    case "BUFFERED":
      return { ...s, buffered: a.buffered };
    case "TRACK_CHANGED":
      // Gapless: the playhead crossed into a new clip during continuous playback
      // — sync the index (drives the highlight + MiniPlayer title) with no reload.
      return a.index >= 0 && a.index < s.tracks.length ? startTrack(s, a.index) : s;
    case "ENDED":
      // Auto-advance, or stop at the end of the queue.
      return canNext(s) ? startTrack(s, s.currentIndex + 1) : { ...s, isPlaying: false, status: "ready" };
    case "ERROR":
      return { ...s, status: "error", isPlaying: false };
    case "CLEAR":
      return initialPlayerState;
    default:
      return s;
  }
}
