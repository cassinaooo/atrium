// mediaSession wiring, factored out of PlayerProvider so the lock-screen /
// background controls are unit-testable without rendering React (jsdom has no
// real mediaSession). The provider passes plain intent callbacks; this module
// owns the browser-API plumbing and the try/catch guards for webviews that
// expose a partial mediaSession.
//
// We can't invoke a real OS media key from CI, so the tests assert that every
// action handler is registered and that each registered handler calls the right
// intent — the part our code owns. (See reference-ci-audio-test-limits: the
// actual background/lock-screen behavior is device-only.)

export interface MediaSessionIntents {
  play: () => void;
  pause: () => void;
  previousTrack: () => void;
  nextTrack: () => void;
  seekTo: (seconds: number) => void;
}

export interface MediaSessionTrack {
  title: string;
  artist?: string;
  artwork?: MediaImage[];
}

const ALL_ACTIONS: MediaSessionAction[] = ["play", "pause", "previoustrack", "nexttrack", "seekto"];

function getMediaSession(nav: Navigator | undefined): MediaSession | null {
  if (!nav || typeof nav !== "object" || !("mediaSession" in nav)) return null;
  return (nav as Navigator).mediaSession ?? null;
}

// Register the lock-screen / notification action handlers. Returns a cleanup
// that unregisters them all (so React effect teardown leaves no dangling refs).
export function wireMediaSession(nav: Navigator, intents: MediaSessionIntents): () => void {
  const ms = getMediaSession(nav);
  if (!ms) return () => {};
  const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* action unsupported in this engine */
    }
  };
  set("play", () => intents.play());
  set("pause", () => intents.pause());
  set("previoustrack", () => intents.previousTrack());
  set("nexttrack", () => intents.nextTrack());
  set("seekto", (details) => {
    if (details.seekTime != null) intents.seekTo(details.seekTime);
  });
  return () => ALL_ACTIONS.forEach((a) => set(a, null));
}

// Set (or clear) the now-playing metadata shown on the lock screen.
export function setMediaSessionMetadata(nav: Navigator, track: MediaSessionTrack | null): void {
  const ms = getMediaSession(nav);
  if (!ms) return;
  if (!track) {
    ms.metadata = null;
    return;
  }
  try {
    ms.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist ?? "Atrium",
      artwork: track.artwork ?? [{ src: "/app/icons/icon-512.png", sizes: "512x512", type: "image/png" }],
    });
  } catch {
    /* MediaMetadata unavailable in some webviews */
  }
}

export function setMediaSessionPlaybackState(nav: Navigator, isPlaying: boolean): void {
  const ms = getMediaSession(nav);
  if (!ms) return;
  try {
    ms.playbackState = isPlaying ? "playing" : "paused";
  } catch {
    /* playbackState unsupported */
  }
}

// Keep the lock-screen scrubber in sync. No-ops on non-finite duration (streamed
// audio reports NaN until known), which would otherwise throw.
export function setMediaSessionPositionState(
  nav: Navigator,
  state: { duration: number; position: number; playbackRate?: number }
): void {
  const ms = getMediaSession(nav);
  if (!ms || typeof ms.setPositionState !== "function") return;
  if (!Number.isFinite(state.duration) || state.duration <= 0) return;
  try {
    ms.setPositionState({
      duration: state.duration,
      position: Math.min(Math.max(state.position, 0), state.duration),
      playbackRate: state.playbackRate ?? 1,
    });
  } catch {
    /* throws on non-finite — guarded above */
  }
}
