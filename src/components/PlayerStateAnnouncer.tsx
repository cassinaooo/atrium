"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/context/PlayerProvider";
import { shouldAnnounce } from "@/lib/sr-reading";

// The ONE live region for player state (docs/screen-reader-experience.md). A
// screen reader hears exactly two player words, ever: "rendering" (cold TTS
// synthesis) or "fetching" (downloading a cached clip) — the silent states a
// user can't infer. Never "paused" (the silence says it) and never "playing"
// (the narration itself is the status). Announcements are 2s leading-edge
// throttled: speak immediately on a state ENTRY, but not if one already fired
// <2s ago; a persisting state does not re-trigger. Lives OUTSIDE the
// aria-hidden MiniPlayer — a live region inside an aria-hidden subtree is mute.
//
// The region's text is written imperatively (textContent, not React state):
// a live region IS an external system — the mutation is what fires the SR
// announcement — and it keeps the throttle from causing cascading renders.
export default function PlayerStateAnnouncer() {
  const { state, seekUi } = usePlayer();
  const track = state.tracks[state.currentIndex] ?? null;
  // Mirrors MiniPlayer's `loading`: no trustworthy clip length yet, or a seek
  // is being prepared.
  const loading = !!track && (!state.durationFinal || seekUi.rendering);
  const word = state.cached ? "fetching" : "rendering";

  const elRef = useRef<HTMLParagraphElement>(null);
  const lastAnnounceAtRef = useRef<number | null>(null);
  const inStateRef = useRef<string | null>(null);

  useEffect(() => {
    const el = elRef.current;
    if (!el) return;
    if (!loading) {
      inStateRef.current = null;
      el.textContent = "";
      return;
    }
    if (inStateRef.current === word) return; // persisting — only entries trigger
    inStateRef.current = word;
    if (shouldAnnounce(lastAnnounceAtRef.current, performance.now())) {
      lastAnnounceAtRef.current = performance.now();
      el.textContent = word;
    }
  }, [loading, word]);

  return (
    <p
      ref={elRef}
      className="sr-only"
      role="status"
      aria-live="polite"
      data-testid="player-state-announcer"
    />
  );
}
