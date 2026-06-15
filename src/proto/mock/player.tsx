"use client";

import React, {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export interface TrackParagraph {
  durationSec: number;
  weights: number[]; // per-sentence share of the paragraph (sums to ~1)
}
export interface Track {
  itemId: string;
  title: string;
  paragraphs: TrackParagraph[];
}

export interface PlayerSnapshot {
  isPlaying: boolean;
  index: number; // current paragraph
  time: number; // seconds elapsed within the current paragraph
  sentence: number; // estimated active sentence within the paragraph
}

interface PlayerValue extends PlayerSnapshot {
  track: Track | null;
  load: (t: Track, opts?: { autoplay?: boolean }) => void;
  play: () => void;
  pause: () => void;
  toggle: () => void;
  seekWithinTrack: (t: number) => void;
  goTo: (index: number) => void;
  next: () => void;
  prev: () => void;
  stop: () => void;
  trackDuration: () => number;
  subscribe: (cb: (s: PlayerSnapshot) => void) => () => void;
}

const PlayerContext = createContext<PlayerValue | null>(null);

function activeSentence(weights: number[], duration: number, time: number): number {
  if (!weights.length) return 0;
  const frac = duration > 0 ? Math.min(1, time / duration) : 0;
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i];
    if (frac <= acc) return i;
  }
  return weights.length - 1;
}

export function PlayerProvider({ children }: { children: React.ReactNode }) {
  const [track, setTrack] = useState<Track | null>(null);
  const [snap, setSnap] = useState<PlayerSnapshot>({
    isPlaying: false,
    index: 0,
    time: 0,
    sentence: 0,
  });

  // Live refs the rAF loop mutates every frame (smooth), independent of React state.
  const trackRef = useRef<Track | null>(null);
  const playingRef = useRef(false);
  const indexRef = useRef(0);
  const timeRef = useRef(0);
  const lastTsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const listeners = useRef(new Set<(s: PlayerSnapshot) => void>());
  const lastUiPush = useRef(0);

  const emit = useCallback(() => {
    const t = trackRef.current;
    const para = t?.paragraphs[indexRef.current];
    const sentence = para ? activeSentence(para.weights, para.durationSec, timeRef.current) : 0;
    const s: PlayerSnapshot = {
      isPlaying: playingRef.current,
      index: indexRef.current,
      time: timeRef.current,
      sentence,
    };
    listeners.current.forEach((cb) => cb(s));
    // throttle React state pushes (~12fps) so the MiniPlayer/UI update without thrash
    const now = performance.now();
    if (now - lastUiPush.current > 80 || !playingRef.current) {
      lastUiPush.current = now;
      setSnap(s);
    }
  }, []);

  const frame = useCallback(
    (ts: number) => {
      const t = trackRef.current;
      if (!t || !playingRef.current) {
        lastTsRef.current = null;
        return;
      }
      if (lastTsRef.current == null) lastTsRef.current = ts;
      const dt = (ts - lastTsRef.current) / 1000;
      lastTsRef.current = ts;
      timeRef.current += dt;

      const para = t.paragraphs[indexRef.current];
      if (para && timeRef.current >= para.durationSec) {
        if (indexRef.current < t.paragraphs.length - 1) {
          indexRef.current += 1;
          timeRef.current = 0; // gapless advance to next paragraph
        } else {
          // end of queue
          timeRef.current = para.durationSec;
          playingRef.current = false;
          emit();
          return;
        }
      }
      emit();
      rafRef.current = requestAnimationFrame(frame);
    },
    [emit],
  );

  const start = useCallback(() => {
    if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    lastTsRef.current = null;
    rafRef.current = requestAnimationFrame(frame);
  }, [frame]);

  useEffect(
    () => () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  const value = useMemo<PlayerValue>(() => {
    const play = () => {
      if (!trackRef.current) return;
      playingRef.current = true;
      emit();
      start();
    };
    const pause = () => {
      playingRef.current = false;
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      emit();
    };
    return {
      ...snap,
      track,
      load(t, opts) {
        trackRef.current = t;
        indexRef.current = 0;
        timeRef.current = 0;
        playingRef.current = false;
        setTrack(t);
        emit();
        if (opts?.autoplay) play();
      },
      play,
      pause,
      toggle() {
        playingRef.current ? pause() : play();
      },
      seekWithinTrack(t) {
        const para = trackRef.current?.paragraphs[indexRef.current];
        if (!para) return;
        timeRef.current = Math.max(0, Math.min(para.durationSec, t));
        emit();
      },
      goTo(index) {
        const t = trackRef.current;
        if (!t) return;
        indexRef.current = Math.max(0, Math.min(t.paragraphs.length - 1, index));
        timeRef.current = 0;
        emit();
        if (playingRef.current) start();
      },
      next() {
        this.goTo(indexRef.current + 1);
      },
      prev() {
        // restart paragraph if >2s in, else go to previous (like real transport)
        if (timeRef.current > 2) {
          timeRef.current = 0;
          emit();
        } else this.goTo(indexRef.current - 1);
      },
      stop() {
        pause();
        trackRef.current = null;
        setTrack(null);
      },
      trackDuration() {
        return trackRef.current?.paragraphs[indexRef.current]?.durationSec ?? 0;
      },
      subscribe(cb) {
        listeners.current.add(cb);
        return () => listeners.current.delete(cb);
      },
    };
  }, [snap, track, emit, start]);

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function usePlayer() {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error("usePlayer must be used inside PlayerProvider");
  return ctx;
}
