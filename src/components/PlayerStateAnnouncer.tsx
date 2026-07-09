"use client";

import { useEffect, useRef } from "react";
import { usePlayer } from "@/context/PlayerProvider";
import { shouldAnnounce } from "@/lib/sr-reading";
import { trackEvent } from "@/lib/telemetry";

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
    const announced = shouldAnnounce(lastAnnounceAtRef.current, performance.now());
    if (announced) {
      lastAnnounceAtRef.current = performance.now();
      el.textContent = word;
    }
    // TEMPORARY diagnostics (device round): the owner saw NO rendering/fetching
    // announcements on device — this tells us whether the announcer even had a
    // state entry to speak (cache hits can resolve before a loading frame).
    trackEvent("sr.probe", { t: "announce", word, announced: String(announced) });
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
