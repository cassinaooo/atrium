"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { usePlayer } from "@/context/PlayerProvider";
import { currentPosition, formatPlayerStatus } from "@/lib/player-status";
import { logSeek } from "@/lib/seek-debug";
import { Play, Pause, Prev, Next } from "./atrium-icons";

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

// Reading-screen only: the docked player shows on `/snippets/<id>` (the reading
// view) — never on `/snippets/new` / `…/edit` or any tab — so it can't cover the
// Collection FAB. Audio keeps playing across navigation; you return to the
// passage to control it.
function isReadingRoute(pathname: string): boolean {
  return /^\/snippets\/[^/]+$/.test(pathname) && pathname !== "/snippets/new";
}

// Docked waveform player (`.mini`). Pinned flush to the viewport bottom so a
// collapsing mobile toolbar can't clip it. Round accent play/pause, title + sub,
// prev/next, and a waveform seek bar (played = solid ink, unplayed = faded ink,
// bronze seeker). Mounted by PlayerProvider; renders nothing until a queue is
// active AND we're on the reading screen.
// Index of the nearest sentence-start time to `v` (so the scrubber moves in
// sentence-aligned chunks). -1 when there are no snaps (other clip / non-reading
// audio) = free seek.
function nearestSnapIndex(v: number, snaps: number[]): number {
  if (!snaps.length) return -1;
  let best = 0;
  let bestD = Math.abs(v - snaps[0]);
  for (let i = 1; i < snaps.length; i++) {
    const d = Math.abs(v - snaps[i]);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

export default function MiniPlayer() {
  const { state, toggle, play, seek, next, prev, canNext, canPrev, seekSnaps, rendering, setSeekUi } =
    usePlayer();
  const [drag, setDrag] = useState<number | null>(null);
  const pathname = usePathname();

  // Smooth the seeker. The engine reports PER-CLIP time via `state.currentTime`
  // only on `timeupdate` (~4Hz) — and we must use that, not the raw <audio>
  // element, because the gapless engine plays the whole queue from one
  // MediaSource (the element's currentTime/duration is the global timeline, often
  // Infinity). So a rAF loop EXTRAPOLATES between the 4Hz samples with wall-clock
  // (same trick as useSpokenScroll) and moves the fill/knob imperatively at 60fps.
  const fillRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<number | null>(null);
  const sampleRef = useRef({ time: 0, at: 0 });
  const durRef = useRef(0);
  const playingRef = useRef(false);
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);
  useEffect(() => {
    sampleRef.current = { time: state.currentTime, at: typeof performance !== "undefined" ? performance.now() : 0 };
    durRef.current = state.duration;
    playingRef.current = state.isPlaying;
  }, [state.currentTime, state.duration, state.isPlaying]);

  const track = state.tracks[state.currentIndex];
  const show = !!track && isReadingRoute(pathname);

  useEffect(() => {
    if (!show) return;
    let raf = 0;
    const tick = () => {
      const dur = durRef.current;
      const s = sampleRef.current;
      let t: number;
      if (dragRef.current != null) t = dragRef.current;
      else t = playingRef.current ? s.time + (performance.now() - s.at) / 1000 : s.time;
      t = Math.max(0, Math.min(dur || 0, t));
      const p = dur > 0 ? (t / dur) * 100 : 0;
      if (fillRef.current) fillRef.current.style.width = `${p}%`;
      if (knobRef.current) knobRef.current.style.left = `${p}%`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [show]);

  if (!show) return null;

  const pos = currentPosition(state.tracks, state.currentIndex);
  const hasDuration = Number.isFinite(state.duration) && state.duration > 0;
  const sliderPos = drag ?? state.currentTime;
  const pct = hasDuration ? Math.min(100, Math.max(0, (sliderPos / state.duration) * 100)) : 0;
  // Dragging the seeker snaps to the nearest sentence start and publishes that
  // sentence so the reading view highlights + scrolls it live (drag preview).
  const onSeekInput = (v: number) => {
    const i = nearestSnapIndex(v, seekSnaps);
    setDrag(i < 0 ? v : seekSnaps[i]);
    setSeekUi({ previewSentence: i < 0 ? null : i });
  };
  const commit = () => {
    if (drag != null) {
      // Land on the sentence start and play from there (the seeker is also a
      // play-from-here control). The reading highlight follows the new time.
      // The track URL's ?v= is the paragraph's audio hash === storage object key.
      let clip: string | undefined;
      try {
        clip = new URL(track.url, "http://x").searchParams.get("v") ?? undefined;
      } catch {
        /* malformed url */
      }
      logSeek({ phase: "scrub-commit", seg: -1, sentence: nearestSnapIndex(drag, seekSnaps), clip, target: drag });
      seek(drag);
      play();
      setDrag(null);
    }
    setSeekUi({ previewSentence: null });
  };

  return (
    <div data-testid="mini-player" className="mini" role="region" aria-label="Now playing">
      <div className="mini-row">
        <button
          type="button"
          data-testid="mini-play"
          onClick={toggle}
          aria-label={state.isPlaying ? "Pause" : "Play"}
          className="mini-btn"
        >
          {state.isPlaying ? <Pause /> : <Play />}
        </button>

        <div className="min-w-0" style={{ flex: 1, minWidth: 0 }}>
          {/* Status: "{title} - {current}/{total}" (the counter is a non-shrinking
              suffix so the title's ellipsis lands before the dash). */}
          <div
            data-testid="mini-status"
            aria-label={pos ? formatPlayerStatus(pos) : track.title}
            className="mini-title"
            style={{ display: "flex" }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {pos ? pos.title : track.title}
            </span>
            {pos && (
              <span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                {" - "}
                {pos.current}/{pos.total}
              </span>
            )}
          </div>
          <div className="mini-sub">{state.isPlaying ? "reading aloud" : "paused"}</div>
        </div>

        <button type="button" className="mini-step" onClick={prev} disabled={!canPrev} aria-label="Previous">
          <Prev />
        </button>
        <button type="button" className="mini-step" onClick={next} disabled={!canNext} aria-label="Next">
          <Next />
        </button>
      </div>

      {/* Waveform seek bar: black played/faded-unplayed bars + a bronze seeker.
          A transparent range input overlays it for keyboard a11y + commit. */}
      <div
        className={rendering ? "scrub scrub-rendering" : "scrub"}
        style={{ position: "relative" }}
        data-testid="mini-scrub"
      >
        {/* fill/knob positions are driven imperatively by the rAF loop above
            (read live audio time @60fps); the inline value is just the first
            paint before rAF takes over. While `rendering`, CSS hides the fill +
            bronze knob and waves the bars dark-grey↔black until the timestamp lands. */}
        <div ref={fillRef} className="scrub-fill" style={{ width: `${pct}%` }} />
        <div ref={knobRef} className="scrub-knob" style={{ left: `${pct}%` }} />
        <input
          type="range"
          data-testid="mini-seek"
          min={0}
          max={hasDuration ? state.duration : 0}
          step={0.1}
          value={hasDuration ? sliderPos : 0}
          disabled={!hasDuration || rendering}
          onChange={(e) => onSeekInput(Number(e.target.value))}
          onPointerUp={commit}
          onKeyUp={commit}
          aria-label="Seek"
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            margin: 0,
            opacity: 0,
            cursor: hasDuration ? "pointer" : "default",
          }}
        />
      </div>

      <div className="time">
        <span>{fmt(sliderPos)}</span>
        <span>{hasDuration ? fmt(state.duration) : "–:–"}</span>
      </div>

      {state.status === "error" && (
        <p data-testid="mini-error" style={{ marginTop: 6, textAlign: "center", fontSize: 12, color: "var(--danger)" }}>
          Couldn&apos;t play this passage.
        </p>
      )}
    </div>
  );
}
