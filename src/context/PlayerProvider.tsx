"use client";

import { createContext, useContext, useEffect, useReducer, useRef } from "react";
import {
  playerReducer,
  initialPlayerState,
  canNext,
  canPrev,
  type PlayerState,
} from "@/lib/player-queue";
import type { QueueTrack } from "@/lib/snippet-audio";
import { createAudioEngine, type AudioEngine } from "@/lib/audio-engine";
import MiniPlayer from "@/components/MiniPlayer";

interface PlayerContextValue {
  state: PlayerState;
  canNext: boolean;
  canPrev: boolean;
  playQueue: (tracks: QueueTrack[], startIndex?: number) => void;
  playSnippet: (track: QueueTrack) => void;
  toggle: () => void;
  next: () => void;
  prev: () => void;
  goTo: (index: number) => void;
  seek: (seconds: number) => void;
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
export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [state, dispatch] = useReducer(playerReducer, initialPlayerState);
  const audioRef = useRef<HTMLAudioElement>(null);
  const engineRef = useRef<AudioEngine | null>(null);
  const playingRef = useRef(false);
  playingRef.current = state.isPlaying;

  // Attach the engine to the shared element once (client-only).
  useEffect(() => {
    if (!audioRef.current) return;
    const engine = createAudioEngine();
    engineRef.current = engine;
    engine.attach(audioRef.current, {
      onTime: (currentTime, duration) => dispatch({ type: "TIME", currentTime, duration }),
      onBuffered: (buffered) => dispatch({ type: "BUFFERED", buffered }),
      onEnded: () => dispatch({ type: "ENDED" }),
      onPlaying: () => dispatch({ type: "PLAY" }),
      onPaused: () => dispatch({ type: "PAUSE" }),
      onError: () => dispatch({ type: "ERROR" }),
    });
    return () => {
      engine.destroy();
      engineRef.current = null;
    };
  }, []);

  // Load the current track whenever it changes; prefetch the next.
  const current = state.tracks[state.currentIndex];
  const currentUrl = current?.url;
  const nextUrl = state.tracks[state.currentIndex + 1]?.url ?? null;
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !current) return;
    engine.load(current);
    engine.prefetch(nextUrl);
    if (playingRef.current) engine.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentUrl]);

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
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!current) {
      navigator.mediaSession.metadata = null;
      return;
    }
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: current.title,
        artist: "Reader",
        artwork: [{ src: "/api/icon/512", sizes: "512x512", type: "image/png" }],
      });
      navigator.mediaSession.playbackState = state.isPlaying ? "playing" : "paused";
    } catch {
      /* MediaMetadata unavailable in some webviews */
    }
  }, [currentUrl, state.isPlaying, current]);

  // mediaSession action handlers (lock-screen buttons) — wired once.
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* unsupported action */
      }
    };
    set("play", () => dispatch({ type: "PLAY" }));
    set("pause", () => dispatch({ type: "PAUSE" }));
    set("previoustrack", () => dispatch({ type: "PREV" }));
    set("nexttrack", () => dispatch({ type: "NEXT" }));
    set("seekto", (d) => d.seekTime != null && engineRef.current?.seek(d.seekTime));
    return () => {
      (["play", "pause", "previoustrack", "nexttrack", "seekto"] as MediaSessionAction[]).forEach((a) => set(a, null));
    };
  }, []);

  // Keep the lock-screen scrubber in sync (only when duration is known/finite).
  useEffect(() => {
    if (typeof navigator === "undefined" || !("mediaSession" in navigator)) return;
    if (!navigator.mediaSession.setPositionState) return;
    if (!Number.isFinite(state.duration) || state.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: state.duration,
        position: Math.min(state.currentTime, state.duration),
        playbackRate: 1,
      });
    } catch {
      /* throws on non-finite — guarded above */
    }
  }, [state.currentTime, state.duration]);

  const value: PlayerContextValue = {
    state,
    canNext: canNext(state),
    canPrev: canPrev(state),
    playQueue: (tracks, startIndex = 0) => dispatch({ type: "SET_QUEUE", tracks, startIndex }),
    playSnippet: (track) => dispatch({ type: "SET_QUEUE", tracks: [track], startIndex: 0 }),
    toggle: () => dispatch(state.isPlaying ? { type: "PAUSE" } : { type: "PLAY" }),
    next: () => dispatch({ type: "NEXT" }),
    prev: () => dispatch({ type: "PREV" }),
    goTo: (index) => dispatch({ type: "GO_TO", index }),
    seek: (seconds) => engineRef.current?.seek(seconds),
  };

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio ref={audioRef} data-testid="player-audio" hidden preload="auto" />
      <MiniPlayer />
    </PlayerContext.Provider>
  );
}
