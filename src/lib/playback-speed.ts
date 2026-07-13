// On-device persistence for the TTS playback SPEED — the reading-view player's
// speed control (the circle on the right of the docked MiniPlayer). Kept
// deliberately local (localStorage, per-browser-profile / per-PWA-install):
// speed is a personal listening preference, not shared content, so there is no
// server sync. Mirrors src/lib/links-flag.ts / src/lib/playback-progress.ts.
//
// Default 1× (normal): an absent/garbage/out-of-set stored value ⇒ 1. All access
// is guarded so SSR and storage-disabled contexts (private mode, sandboxed
// iframes) degrade to the default instead of throwing.

const KEY = "playback:speed";

// The cycle the speed button steps through, in order. Tapping advances to the
// next and wraps from the last back to the first. This is the single source of
// truth for both the UI cycle and the persisted-value validation.
export const PLAYBACK_SPEEDS = [1, 1.25, 1.5, 2, 3] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export const DEFAULT_PLAYBACK_SPEED: PlaybackSpeed = 1;

// The next speed in the cycle, wrapping past the end back to the first. An
// unknown current value (e.g. a legacy stored rate no longer in the set) restarts
// at the first entry. Pure — unit-tested and reused by the MiniPlayer button.
export function nextSpeed(current: number): PlaybackSpeed {
  const i = PLAYBACK_SPEEDS.indexOf(current as PlaybackSpeed);
  if (i === -1) return PLAYBACK_SPEEDS[0];
  return PLAYBACK_SPEEDS[(i + 1) % PLAYBACK_SPEEDS.length];
}

function isPlaybackSpeed(v: unknown): v is PlaybackSpeed {
  return typeof v === "number" && (PLAYBACK_SPEEDS as readonly number[]).includes(v);
}

function store(): Storage | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch {
    /* accessing localStorage can throw in sandboxed/blocked contexts */
  }
  return null;
}

export function getPlaybackSpeed(): PlaybackSpeed {
  const raw = store()?.getItem(KEY);
  if (raw == null) return DEFAULT_PLAYBACK_SPEED;
  const v = Number(raw);
  return isPlaybackSpeed(v) ? v : DEFAULT_PLAYBACK_SPEED;
}

export function setPlaybackSpeed(speed: number): void {
  // Never persist a value outside the cycle — a corrupt store would then feed a
  // bogus rate straight into the <audio> element on the next load.
  if (!isPlaybackSpeed(speed)) return;
  try {
    store()?.setItem(KEY, String(speed));
  } catch {
    /* best-effort: a full/blocked store must not break the control */
  }
}
