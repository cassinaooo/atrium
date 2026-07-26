"use client";

import { createContext, useContext, useCallback, useEffect, useReducer, useRef, useState } from "react";
import {
  playerReducer,
  initialPlayerState,
  canNext,
  canPrev,
  type PlayerState,
} from "@/lib/player-queue";
import type { QueueTrack } from "@/lib/snippet-audio";
import { createAudioEngine, type AudioEngine } from "@/lib/audio-engine";
import { createPlayerClock, type PlayerClock } from "@/lib/player-clock";
import {
  wireMediaSession,
  setMediaSessionMetadata,
  setMediaSessionPlaybackState,
  setMediaSessionPositionState,
} from "@/lib/media-session";
import MiniPlayer from "@/components/MiniPlayer";
import { withBase } from "@/lib/base-path";
import { getPlaybackSpeed, setPlaybackSpeed, nextSpeed } from "@/lib/playback-speed";
import { getSrGapsEnabled, SR_GAPS_FLAG_CHANGED_EVENT } from "@/lib/sr-gaps-flag";
import PlayerStateAnnouncer from "@/components/PlayerStateAnnouncer";
import { captureError, breadcrumb, trackEvent } from "@/lib/telemetry";
import { noteListenStart, noteListenStop } from "@/lib/reading-session";

// The inter-paragraph HOLD asset (encoded silence). withBase() applies the app's
// basePath so the raw fetch inside the engine resolves under /app.
const HOLD_URL = withBase("/sr-hold.m4a");

interface PlayerContextValue {
  state: PlayerState;
  // The out-of-React playhead store (src/lib/player-clock.ts). Read `getTime()` in a
  // rAF for a per-frame position with no re-render, or `subscribe` via
  // useSyncExternalStore where a component genuinely needs to re-render on a tick
  // (the MiniPlayer scrubber). It is deliberately NOT in `state` — that's the whole
  // point of the split (a 4–8Hz playhead must not re-render the reading view).
  clock: PlayerClock;
  canNext: boolean;
  canPrev: boolean;
  // True once the user has pressed pause at least once THIS launch (via the
  // player controls or the lock screen). Gates the PWA install prompt — we ask to
  // install only after the first pause, not on Home render, keeping the first
  // Home render calm. Programmatic pauses (seek/stage) do NOT arm this.
  hasPausedOnce: boolean;
  playQueue: (tracks: QueueTrack[], startIndex?: number) => void;
  // Stage a queue PAUSED at `startIndex` without starting audio — the docked
  // player appears for that passage at its saved spot (resume-from-last-sentence),
  // ready to continue. Not counted as a "play".
  primeQueue: (tracks: QueueTrack[], startIndex?: number) => void;
  playSnippet: (track: QueueTrack) => void;
  toggle: () => void;
  play: () => void;
  pause: () => void;
  // The current TTS playback speed (1 = normal). Persisted on-device.
  playbackRate: number;
  // Advance to the next speed in the cycle (1 → 1.25 → 1.5 → 2 → 3 → 1),
  // applying it to the engine and persisting it. Drives the MiniPlayer's speed
  // button.
  cyclePlaybackSpeed: () => void;
  next: () => void;
  prev: () => void;
  goTo: (index: number) => void;
  seek: (seconds: number) => void;
  // Ease the volume to `to` (0..1) over `ms` — the sentence-seek "rendering" wait
  // fades the sound DOWN while a tapped clip synthesizes and back UP on resume.
  fade: (to: number, ms: number) => void;
  // Fade in only after the seek lands (mutes the brief pre-seek blip on resume).
  fadeInAfterSeek: (to: number, ms: number, onLanded?: (clipTime: number) => void) => void;
  // The CURRENT per-clip playback time (s) — read where a seek actually landed.
  clipTime: () => number;
  // Buffer up to `seconds` into the current clip even past back-pressure (so a far
  // seek target can buffer); 0 restores normal back-pressure.
  setBufferGoal: (seconds: number) => void;
  // Force a fresh gapless rebuild of the current queue position — recovery for a
  // wedged MediaSource (e.g. a deferred seek whose clip never buffered: a torn-down
  // / aborted source feeding nothing). Re-issues setQueue at the current index.
  rebuildCurrent: () => void;
  // Hard-stop + dismiss: stop the audio engine AND empty the queue so the docked
  // MiniPlayer unmounts. Use when a passage's content/identity changes out from under
  // playback (refine / revert) or when leaving the passage — a bare CLEAR only empties
  // the UI state, leaving the MediaSource playing (the gapless sync effect skips an
  // empty queue), so this calls engine.stop() too.
  clear: () => void;
  // Two-way scrubber↔text seam. The reading view publishes the current clip's
  // sentence-start times (`snaps`) so the MiniPlayer can snap the drag to sentence
  // boundaries; the MiniPlayer publishes the snapped sentence index while dragging
  // (`previewSentence`) so the reading view can light it up + scroll to it. Both
  // partial-merge through setSeekUi.
  seekUi: SeekUi;
  setSeekUi: (partial: Partial<SeekUi>) => void;
  // The reading view registers how to play a sentence (its battle-tested tap
  // logic — same-clip seek + postSeekHold, or the deferred resolver); the
  // MiniPlayer calls `scrubCommit` on scrubber RELEASE so a let-go plays exactly
  // as if that sentence were tapped. Registration is a ref (no render churn).
  registerScrubCommit: (fn: ((sentence: number) => void) | null) => void;
  scrubCommit: (sentence: number) => void;
}

// `seeking` is true while the user is actively dragging the scrubber — the audio
// is paused/faded and the reading view fast-follows the previewed sentence,
// bypassing the normal "leave the scroll alone after a user gesture" rule.
interface SeekUi {
  snaps: number[];
  previewSentence: number | null;
  rendering: boolean;
  seeking: boolean;
  // Whether the ACTIVE paragraph has SETTLED — its real forced-alignment landed (or
  // the poll gave up, or alignment is off). Drives ONLY the clip-TIME readout now: until
  // settled the MiniPlayer shows "--:--", so an estimated time is never painted then
  // shifted when alignment arrives (#128, see reading-settle.ts). Defaults true so
  // non-alignment / non-reading contexts paint normally.
  settled: boolean;
  // Whether the scrubber's MARKERS + seeker are usable: every sentence start is at least
  // "derived" (reasonable certainty), so we show the markers and let their positions
  // re-derive toward the certain timestamps as alignment lands (the progressive-trust
  // scrubber — supersedes #128's withhold-until-settled for marker VISIBILITY; the time
  // readout still waits for `settled`). Defaults true (estimate mode / non-reading paint
  // immediately, exactly as before).
  seekable: boolean;
  // Use the asymmetric first-interval snap (seg0↔seg1 75/25) — on only in alignment mode
  // so estimate-mode snapping is byte-for-byte unchanged. Defaults false (symmetric).
  biasedSnap: boolean;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used within <PlayerProvider>");
  return ctx;
}

// Owns the single shared <audio> + the imperative AudioEngine, and renders the
// global MiniPlayer. Lives in the root layout so playback survives the hard
// tab navigations in MainNav.
//
// Two playback flows, chosen by `engine.gapless`:
//   - GAPLESS (Android/desktop Chrome): the engine plays the WHOLE queue from one
//     continuous SourceBuffer. We hand it the queue via setQueue and it reports
//     clip boundaries via onTrackChange — no per-clip reload, so backgrounded
//     playback never hits the silent gap that drops Android audio focus.
//   - PER-CLIP (native fallback — no MediaSource, e.g. iOS < 17.1): the original
//     flow — load the current track, advance on ENDED.
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(playerReducer, initialPlayerState);
  const audioRef = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const playingRef = useRef(false);
  // The high-frequency playhead lives OUTSIDE React state (see player-clock.ts): the
  // engine reports time ~4–8×/sec, and routing that through the reducer used to
  // re-render the whole reading view on every tick. Now onTime writes it here (no
  // provider render) and only the scrubber/highlight opt in. Stable for the session.
  // Lazy useState (not a ref) so it's created exactly once yet readable during render
  // (to place into the context value). Its identity never changes, so it never
  // re-renders anything — the clock notifies its own subscribers imperatively.
  const [clock] = useState<PlayerClock>(() => createPlayerClock());
  // Last clip metadata dispatched to the reducer, so onTime dispatches META ONLY when
  // one of these actually changes (they change once per clip, not per time report).
  const lastMetaRef = useRef({ duration: -1, durationFinal: false, cached: false });
  // Armed the first time the user deliberately presses pause this launch (visible
  // control or lock screen) — the install-prompt trigger. `useState` (not a ref)
  // so consumers re-render when it flips; idempotent so re-pauses are cheap.
  const [hasPausedOnce, setHasPausedOnce] = useState(false);
  // React bails out of a re-render when the value is unchanged, so setting true
  // again after the first pause is a no-op.
  const armFirstPause = useCallback(() => setHasPausedOnce(true), []);
  // On-device playback speed, hydrated from localStorage via a lazy initializer
  // (nested in a fn so it reads once, on mount — dodging the setState-in-effect
  // lint rule). Safe against a hydration mismatch: `playbackRate` only reaches the
  // DOM through the MiniPlayer's speed label, and the MiniPlayer renders nothing
  // until a queue is active (well after mount), so SSR's default value is never in
  // the compared markup. getPlaybackSpeed returns the default under SSR (no
  // localStorage). The apply effect below pushes it into the engine after attach.
  const [playbackRate, setPlaybackRateState] = useState<number>(() => getPlaybackSpeed());
  // Mirror the latest committed isPlaying into a ref (in a commit-phase effect,
  // not during render) so the load effects below can decide whether to auto-play
  // on a track/queue change without depending on isPlaying — which would re-fire
  // them on every play/pause. Declared before those effects so it runs first.
  useEffect(() => {
    playingRef.current = state.isPlaying;
  }, [state.isPlaying]);
  // The queue index the engine is currently playing. Lets us tell an
  // engine-driven advance (onTrackChange — already in sync) apart from a
  // user-driven jump (next/prev/tap — needs the engine to seek/rebuild).
  const engineIndexRef = useRef(0);

  // Mirror the data the engine callbacks (registered once, on mount) need to stamp
  // audio.* telemetry with the CURRENT clip context — they close over refs, not the
  // stale mount-time state. Updated every commit.
  const liveRef = useRef({ tracks: state.tracks, durationFinal: state.durationFinal, buffered: state.buffered });
  useEffect(() => {
    liveRef.current = { tracks: state.tracks, durationFinal: state.durationFinal, buffered: state.buffered };
  });
  const lastStallAtRef = useRef(0); // throttle audio.stall (a cold stream can `waiting` repeatedly)
  // The current clip's seg index + cache token + per-clip playhead, for audio.* logs.
  const audioCtx = useCallback((): { seg: number; clip: string | null; clipTime: number } => {
    const tr = liveRef.current.tracks[engineIndexRef.current];
    let clip: string | null = null;
    try {
      clip = tr ? new URL(tr.url, location.href).searchParams.get("v") : null;
    } catch {
      /* relative URL parse guard */
    }
    const clipTime = Math.round((engineRef.current?.currentClipTime() ?? 0) * 10) / 10;
    return { seg: tr?.segmentIndex ?? -1, clip, clipTime };
  }, []);
  // Raw <audio> element state for the freeze diagnostics (readyState 0–4,
  // networkState 0–3, paused/seeking) — the exact wedge signature.
  const elState = useCallback((): Record<string, number | string> => {
    const el = audioRef.current;
    if (!el) return { readyState: -1, networkState: -1, paused: "?", seeking: "?" };
    return { readyState: el.readyState, networkState: el.networkState, paused: el.paused ? "1" : "0", seeking: el.seeking ? "1" : "0" };
  }, []);

  // Two-way scrubber↔text state (see PlayerContextValue.seekUi).
  const [seekUi, setSeekUiState] = useState<SeekUi>({
    snaps: [],
    previewSentence: null,
    rendering: false,
    seekable: true,
    biasedSnap: false,
    seeking: false,
    settled: true,
  });
  const setSeekUi = useCallback(
    (partial: Partial<SeekUi>) => setSeekUiState((prev) => ({ ...prev, ...partial })),
    []
  );
  // Reading-view-registered "play this sentence" handler (see scrubCommit).
  const scrubCommitRef = useRef<((sentence: number) => void) | null>(null);
  const registerScrubCommit = useCallback((fn: ((sentence: number) => void) | null) => {
    scrubCommitRef.current = fn;
  }, []);
  const scrubCommit = useCallback((sentence: number) => scrubCommitRef.current?.(sentence), []);

  // Attach the engine to the shared element once (client-only).
  useEffect(() => {
    if (!audioRef.current) return;
    // holdUrl: the inter-paragraph HOLD asset (encoded silence, same vendored
    // encoder as every clip) the gapless engine appends between paragraphs —
    // the SR cursor-follow tick lands in that beat. Optional: a failed fetch
    // simply means no pads. holdSeconds MUST match the asset (3 fragments ×
    // 0.512s from scripts/extend-silence-fixture.mjs) — the engine uses it to
    // place the announcement boundary at pad START even for header-less clips.
    //
    // Gated on the Settings → ACCESSIBILITY "Screen reader gaps" flag (default
    // OFF): pass null when disabled so no pads are appended. A live toggle is
    // pushed via engine.setHold() by the sync effect below.
    const engine = createAudioEngine({
      holdUrl: getSrGapsEnabled() ? HOLD_URL : null,
      holdSeconds: 1.536,
    });
    engineRef.current = engine;
    // The playback strategy (gapless MSE vs native) is the single most useful bit
    // of context for the device-only audio bugs CI can't reproduce — record it.
    breadcrumb("audio", "engine.ready", { gapless: engine.gapless });
    engine.attach(audioRef.current, {
      onTime: (currentTime, duration, durationFinal, cached) => {
        // High-freq playhead → the out-of-React clock store (no provider render).
        clock.set(currentTime);
        // Low-freq clip metadata → the reducer, but ONLY on a real change (else a
        // 4–8Hz stream of identical META would re-render exactly what we just moved
        // OUT of the render path). status also needs the first report to flip
        // loading→ready, so force a dispatch while still loading.
        const m = lastMetaRef.current;
        if (m.duration !== duration || m.durationFinal !== durationFinal || m.cached !== cached) {
          lastMetaRef.current = { duration, durationFinal, cached };
          dispatch({ type: "META", duration, durationFinal, cached });
        }
      },
      onBuffered: (buffered) => dispatch({ type: "BUFFERED", buffered }),
      onEnded: () => {
        noteListenStop(); // reading-session: listened-time stopwatch closes with the audio
        trackEvent("audio.ended", { ...audioCtx() });
        // Queue COMPLETION (a headline TTS metric): onEnded fires once at whole-queue
        // end on the gapless path, and per-clip on native — so it's a completion only
        // when the engine is on the LAST clip. engineIndexRef is the live clip index.
        const tracks = liveRef.current.tracks;
        if (tracks.length && engineIndexRef.current >= tracks.length - 1) {
          trackEvent("reading.completed", { tracks: tracks.length });
        }
        dispatch({ type: "ENDED" });
      },
      onPlaying: () => {
        // reading-session: audio audibly started — the ground truth behind
        // listened_ms and the once-per-session sample.listened funnel event.
        noteListenStart(liveRef.current.tracks[engineIndexRef.current]?.groupId);
        trackEvent("audio.play", { ...audioCtx() });
        dispatch({ type: "PLAY" });
      },
      onPaused: () => {
        noteListenStop();
        trackEvent("audio.pause", { ...audioCtx() });
        dispatch({ type: "PAUSE" });
      },
      // Underrun (`waiting`/`stalled`) — where a frozen scrubber hides. Throttled so
      // a cold stream that keeps re-entering `waiting` can't flood the logs.
      onStall: () => {
        const now = typeof performance !== "undefined" ? performance.now() : 0;
        if (now - lastStallAtRef.current < 500) return;
        lastStallAtRef.current = now;
        const { durationFinal, buffered } = liveRef.current;
        // durationFinal as a STRING — the Sentry log reader renders only string/number
        // attrs, never booleans (a bool field comes back null). See reference-sentry-logs.
        trackEvent("audio.stall", { ...audioCtx(), ...elState(), durationFinal: durationFinal ? "final" : "growing", buffered: Math.round(buffered) });
      },
      // The element kept playing but `timeupdate` stopped firing (>1s) — the UI clock/
      // knob/highlight would freeze without the engine's fallback poll. Record it.
      onTimeupdateStall: () => {
        trackEvent("audio.timeupdate_stall", { ...audioCtx(), ...elState() });
      },
      // The element's play() promise rejected (e.g. a pause interrupted an in-flight
      // play — the suspected rapid-scrub freeze). Log the reason + element state.
      onPlayError: (err) => {
        const name = err instanceof Error ? err.name : "unknown";
        const message = err instanceof Error ? err.message.slice(0, 120) : String(err).slice(0, 120);
        trackEvent("audio.play_blocked", { ...audioCtx(), ...elState(), reason: name, message });
      },
      // Every engine error path (MSE append/quota, fetch underrun, element error)
      // funnels here. Capture with the strategy + MediaError code so an iOS
      // background underrun arrives with enough context to act on.
      onError: (err) => {
        noteListenStop(); // whatever was playing isn't audible anymore
        const strategy = engine.gapless ? "gapless" : "native";
        const code = audioRef.current?.error?.code ?? null;
        captureError(err, { context: "audio-engine", strategy, mediaErrorCode: code });
        // Also a queryable structured log (the captureError mints an Issue; this keeps
        // audio.* filterable end-to-end alongside play/pause/stall).
        trackEvent("audio.error", { ...audioCtx(), strategy, code });
        dispatch({ type: "ERROR" });
      },
      onTrackChange: (index) => {
        const from = engineIndexRef.current;
        engineIndexRef.current = index;
        breadcrumb("audio", "track.change", { index });
        // Engine-driven advance (the playhead crossed a clip boundary on its own).
        trackEvent("audio.track_change", { from, to: index, driver: "engine" });
        dispatch({ type: "TRACK_CHANGED", index });
      },
      // Recovery, not an error: the engine freed a full SourceBuffer by dropping
      // already-played audio. A breadcrumb (not a captured exception) keeps buffer
      // pressure visible — so eviction can't silently mask a runaway-buffer bug.
      onEvict: ({ start, end }) =>
        breadcrumb("audio", "buffer.evict", { fromSec: Math.round(start), toSec: Math.round(end) }),
      // The SourceBuffer rejected 'sequence' mode — gapless concat may be degraded.
      // Breadcrumb (not an error) so a real engine incompatibility is visible.
      onModeUnsupported: ({ requested, actual }) =>
        breadcrumb("audio", "sourcebuffer.mode_unsupported", { requested, actual }),
      // A clip fetch hit a transient network failure — ordinary mobile flakiness,
      // not an actionable bug. Breadcrumb (not captureError) so the audio path
      // stays observable without minting low-signal issues (READER-APP-5).
      onNetworkError: (err) =>
        breadcrumb("audio", "clip.network_error", {
          message: err instanceof Error ? err.message : String(err),
        }),
    });
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
    // audioCtx is a stable useCallback([]) — the engine attaches once, on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push the chosen rate into the engine whenever it changes (and once on mount,
  // after the attach effect above has created the engine). The engine re-asserts
  // this on every clip load, so new paragraphs keep the rate.
  useEffect(() => {
    engineRef.current?.setPlaybackRate(playbackRate);
  }, [playbackRate]);

  // Keep the engine's inter-paragraph HOLD in sync with the Settings →
  // ACCESSIBILITY "Screen reader gaps" flag. The flag is on-device (localStorage);
  // Settings dispatches SR_GAPS_FLAG_CHANGED_EVENT on flip, and a change from
  // another tab/PWA-context lands via the native `storage` event — so a mid-session
  // toggle takes effect on the next paragraph boundary without a reload.
  useEffect(() => {
    const sync = () =>
      engineRef.current?.setHold(getSrGapsEnabled() ? HOLD_URL : null);
    window.addEventListener(SR_GAPS_FLAG_CHANGED_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(SR_GAPS_FLAG_CHANGED_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const current = state.tracks[state.currentIndex];
  const currentUrl = current?.url;
  const nextUrl = state.tracks[state.currentIndex + 1]?.url ?? null;
  const tracks = state.tracks;

  // A new clip starts at the origin: reset the out-of-React playhead and the META
  // dedupe sentinel (so the first onTime of the new clip always dispatches META,
  // flipping loading→ready even if its duration coincidentally matches the last).
  // Keyed on the current track's URL so it fires on both an index change and a
  // whole-queue swap that keeps the same index.
  useEffect(() => {
    clock.reset();
    lastMetaRef.current = { duration: -1, durationFinal: false, cached: false };
    // clock is a stable session ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUrl]);

  // GAPLESS — (re)build the continuous timeline whenever the QUEUE changes.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !engine.gapless || !tracks.length) return;
    engineIndexRef.current = state.currentIndex;
    engine.setQueue(tracks, state.currentIndex);
    if (playingRef.current) engine.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tracks]);

  // PER-CLIP (native fallback, no MSE) — load the current track; prefetch the next.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || engine.gapless || !current) return;
    engine.load(current);
    engine.prefetch(nextUrl);
    if (playingRef.current) engine.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUrl]);

  // GAPLESS — a user-driven index change (next/prev/tap/lock-screen) seeks within
  // the buffered timeline, or rebuilds from there if that clip isn't buffered yet.
  // Engine-driven advances (onTrackChange) are already in sync and skip this.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !engine.gapless || !tracks.length) return;
    if (state.currentIndex === engineIndexRef.current) return;
    engineIndexRef.current = state.currentIndex;
    if (!engine.goTo(state.currentIndex)) engine.setQueue(tracks, state.currentIndex);
    if (playingRef.current) engine.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.currentIndex]);

  // Reflect explicit play/pause toggles (track changes are handled above).
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !current) return;
    if (state.isPlaying) engine.play();
    else engine.pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.isPlaying]);

  // mediaSession metadata + playback state (lock-screen / notification).
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    setMediaSessionMetadata(navigator, current ? { title: current.title } : null);
    setMediaSessionPlaybackState(navigator, state.isPlaying);
  }, [currentUrl, state.isPlaying, current]);

  // mediaSession action handlers (lock-screen buttons) — wired once.
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    return wireMediaSession(navigator, {
      play: () => dispatch({ type: "PLAY" }),
      pause: () => {
        armFirstPause(); // lock-screen pause counts as a deliberate user pause
        dispatch({ type: "PAUSE" });
      },
      previousTrack: () => dispatch({ type: "PREV" }),
      nextTrack: () => dispatch({ type: "NEXT" }),
      seekTo: (seconds) => {
        const from = Math.round((engineRef.current?.currentClipTime() ?? 0) * 10) / 10;
        trackEvent("audio.seek", { ...audioCtx(), from, to: Math.round(seconds * 10) / 10, via: "lockscreen" });
        engineRef.current?.seek(seconds);
      },
    });
    // audioCtx is a stable useCallback([]) — mediaSession handlers wire once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the lock-screen scrubber in sync (guarded on finite duration inside). The OS
  // EXTRAPOLATES position from playbackRate between updates, so it doesn't need a
  // ~4–8Hz feed — we set it when the duration / play-state / rate changes, reading
  // the live playhead from the clock. (Previously this fired on every time report.)
  useEffect(() => {
    if (typeof navigator === "undefined") return;
    setMediaSessionPositionState(navigator, { duration: state.duration, position: clock.getTime(), playbackRate });
    // clock is a stable session ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.duration, state.isPlaying, playbackRate]);

  // FREEZE DIAGNOSTIC (no recovery yet): an ALWAYS-ON detector of intent↔element
  // desync (the earlier isPlaying-gated version missed the wedge — after the freeze
  // the reducer's isPlaying goes false, so the restart attempt was never watched).
  // Two wedge kinds: `intent_paused` = the app intends to play (reducer isPlaying via
  // playingRef) but the element is PAUSED past a grace window (a play() that didn't
  // take / a restart the engine ignored); `stalled_playing` = the element claims to
  // be playing but currentTime is FROZEN and it isn't seeking (the readyState=4,
  // paused=0 stall seen on preview). Emit ONCE per episode with full element state.
  useEffect(() => {
    const el = audioRef.current;
    if (!el || typeof setInterval !== "function" || typeof performance === "undefined") return;
    // Only run while the app INTENDS to play: both wedge kinds require intent-to-play
    // (intent_paused = want-play-but-element-paused; stalled_playing = want-play-but-
    // clock-frozen). With no intent there's nothing to detect, so gating the interval
    // on `isPlaying` keeps this 2.5Hz poll from waking the CPU for the whole app
    // session (idle Home, paused reading) — it now ticks only during playback.
    if (!state.isPlaying) return;
    let pausedSince = 0; // when intent-play-but-paused began
    let lastT = el.currentTime;
    let lastChangeAt = performance.now();
    let reported = false;
    let recoveredAt = 0; // cooldown so a recovery can't fire every tick
    let recoverCount = 0; // cap attempts per episode (reset when playback resumes)
    const id = setInterval(() => {
      const now = performance.now();
      const intentPlay = playingRef.current;
      const t = el.currentTime;
      const advancing = t !== lastT;
      if (advancing) {
        lastT = t;
        lastChangeAt = now;
        recoverCount = 0; // playback moved → episode over
      }
      // No intent to play → nothing can be wedged; reset.
      if (!intentPlay) {
        pausedSince = 0;
        reported = false;
        recoverCount = 0;
        return;
      }
      const intentPaused = el.paused; // want play, element paused
      const stalledPlaying = !el.paused && !el.seeking && !advancing && now - lastChangeAt > 2000;
      if (!intentPaused && !stalledPlaying) {
        pausedSince = 0;
        reported = false;
        return;
      }
      if (intentPaused && pausedSince === 0) pausedSince = now;
      const wedgeMs = intentPaused ? now - pausedSince : now - lastChangeAt;
      const kind = intentPaused ? "intent_paused" : "stalled_playing";
      if (wedgeMs > 1200 && !reported) {
        reported = true;
        trackEvent("audio.wedge", { ...audioCtx(), ...elState(), kind, flat_ms: Math.round(wedgeMs), buffered: Math.round(liveRef.current.buffered) });
      }
      // RECOVERY: a SUSTAINED wedge (give the natural stall ~3.5s to self-clear first;
      // the 2.8s instances on preview recovered on their own). intent_paused → just
      // re-assert play(); stalled_playing → the element's clock is frozen on a wedged
      // MediaSource, which only a FRESH SourceBuffer clears — rebuild at the current
      // index + reseek to the frozen position. Cooldown 6s, capped per episode.
      const engine = engineRef.current;
      if (wedgeMs > 3500 && now - recoveredAt > 6000 && recoverCount < 3 && engine) {
        recoveredAt = now;
        recoverCount += 1;
        const pos = Math.round((engine.currentClipTime?.() ?? el.currentTime) * 10) / 10;
        if (intentPaused) {
          trackEvent("audio.recover", { ...audioCtx(), ...elState(), kind, method: "replay", pos, attempt: recoverCount });
          engine.play();
        } else if (engine.gapless && liveRef.current.tracks.length) {
          // engineIndexRef (a ref) is the current clip — state.currentIndex would be
          // stale here (this effect is mount-once).
          const idx = engineIndexRef.current;
          trackEvent("audio.recover", { ...audioCtx(), ...elState(), kind, method: "rebuild", pos, attempt: recoverCount });
          engine.setQueue(liveRef.current.tracks, idx);
          if (pos > 0.5) engine.seek(pos); // restore the frozen position in the fresh buffer
          engine.play();
        }
      }
    }, 400);
    return () => clearInterval(id);
  }, [state.isPlaying, audioCtx, elState]);

  const value: PlayerContextValue = {
    state,
    clock,
    canNext: canNext(state),
    canPrev: canPrev(state),
    hasPausedOnce,
    playQueue: (tracks, startIndex = 0) => {
      trackEvent("snippet.played", { tracks: tracks.length, startIndex });
      dispatch({ type: "SET_QUEUE", tracks, startIndex });
    },
    primeQueue: (tracks, startIndex = 0) => {
      breadcrumb("audio", "queue.prime", { tracks: tracks.length, startIndex });
      dispatch({ type: "SET_QUEUE", tracks, startIndex, play: false });
    },
    playSnippet: (track) => {
      trackEvent("snippet.played", { tracks: 1, startIndex: 0 });
      dispatch({ type: "SET_QUEUE", tracks: [track], startIndex: 0 });
    },
    toggle: () => {
      // Log the play/pause BUTTON intent so a restart attempt the engine ignores
      // (audio.intent play, then no audio.play) is visible (freeze diagnostic).
      trackEvent("audio.intent", { ...audioCtx(), ...elState(), action: state.isPlaying ? "pause" : "play", via: "toggle" });
      // A toggle from playing → paused is a deliberate user pause (the install
      // prompt's trigger). Play→pause only; a play never arms it.
      if (state.isPlaying) armFirstPause();
      dispatch(state.isPlaying ? { type: "PAUSE" } : { type: "PLAY" });
    },
    play: () => dispatch({ type: "PLAY" }),
    pause: () => dispatch({ type: "PAUSE" }),
    playbackRate,
    cyclePlaybackSpeed: () => {
      const rate = nextSpeed(playbackRate);
      trackEvent("audio.speed", { rate });
      setPlaybackRateState(rate); // the apply effect pushes it to the engine
      setPlaybackSpeed(rate); // persist on-device
    },
    next: () => dispatch({ type: "NEXT" }),
    prev: () => dispatch({ type: "PREV" }),
    goTo: (index) => dispatch({ type: "GO_TO", index }),
    seek: (seconds) => {
      const from = Math.round((engineRef.current?.currentClipTime() ?? 0) * 10) / 10;
      trackEvent("audio.seek", { ...audioCtx(), from, to: Math.round(seconds * 10) / 10, via: "context" });
      engineRef.current?.seek(seconds);
    },
    fade: (to, ms) => engineRef.current?.fade(to, ms),
    fadeInAfterSeek: (to, ms, onLanded) => engineRef.current?.fadeInAfterSeek(to, ms, onLanded),
    clipTime: () => engineRef.current?.currentClipTime() ?? 0,
    setBufferGoal: (seconds) => engineRef.current?.setBufferGoal(seconds),
    rebuildCurrent: () => {
      const engine = engineRef.current;
      if (!engine || !engine.gapless || !state.tracks.length) return;
      engineIndexRef.current = state.currentIndex;
      engine.setQueue(state.tracks, state.currentIndex);
      if (playingRef.current) engine.play();
    },
    clear: () => {
      engineRef.current?.stop();
      dispatch({ type: "CLEAR" });
    },
    seekUi,
    setSeekUi,
    registerScrubCommit,
    scrubCommit,
  };

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio ref={audioRef} data-testid="player-audio" hidden preload="auto" />
      <MiniPlayer />
      {/* The one SPOKEN player state (rendering/fetching, 2s throttle) — must sit
          outside the aria-hidden MiniPlayer or it would be mute. */}
      <PlayerStateAnnouncer />
    </PlayerContext.Provider>
  );
}
