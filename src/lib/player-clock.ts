// The high-frequency playback CLOCK, kept OUT of React state.
//
// The audio element reports `currentTime` ~4–8×/sec (native `timeupdate` + the
// engine's fallback poll). It used to live in the player REDUCER, so every report
// re-rendered PlayerProvider and — through the shared context — the whole reading
// view (`SnippetView`, a 2k-line component) 4–8×/sec during playback, even though
// the expensive paragraph DOM is memoized and never actually changed.
//
// This tiny external store carries the clock instead. Writes NEVER re-render the
// provider tree; consumers opt in explicitly:
//   • the sentence-highlight rAF + the MiniPlayer knob rAF read `getTime()` each
//     frame WITHOUT subscribing (no render at all), and
//   • the MiniPlayer scrubber (readout / <input> / aria) subscribes via
//     `useSyncExternalStore`, so ONLY that small component re-renders on a tick.
//
// The infrequent, render-affecting fields (duration / durationFinal / cached /
// status) stay in the reducer — they change once per clip and DO need to trigger a
// reconcile. Only `time` moved here.
export interface PlayerClock {
  /** Latest per-clip playhead (seconds). Cheap synchronous read for rAF loops. */
  getTime(): number;
  /** Set the playhead and notify subscribers. Called from the engine's onTime. */
  set(time: number): void;
  /** Reset to 0 (a new clip starts at the origin) + notify. */
  reset(): void;
  /** useSyncExternalStore subscribe. Returns an unsubscribe. */
  subscribe(cb: () => void): () => void;
}

export function createPlayerClock(): PlayerClock {
  let time = 0;
  const subs = new Set<() => void>();
  const notify = () => {
    for (const cb of subs) cb();
  };
  return {
    getTime: () => time,
    set(next: number) {
      if (next === time) return; // identical report → no notification (cheap dedupe)
      time = next;
      notify();
    },
    reset() {
      if (time === 0) return;
      time = 0;
      notify();
    },
    subscribe(cb) {
      subs.add(cb);
      return () => {
        subs.delete(cb);
      };
    },
  };
}
