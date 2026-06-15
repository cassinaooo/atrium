"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { usePlayer } from "@/context/PlayerProvider";
import { currentPosition, formatPlayerStatus } from "@/lib/player-status";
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
export default function MiniPlayer() {
  const { state, toggle, seek, next, prev, canNext, canPrev } = usePlayer();
  const [drag, setDrag] = useState<number | null>(null);
  const pathname = usePathname();

  const track = state.tracks[state.currentIndex];
  if (!track || !isReadingRoute(pathname)) return null;

  const pos = currentPosition(state.tracks, state.currentIndex);
  const hasDuration = Number.isFinite(state.duration) && state.duration > 0;
  const sliderPos = drag ?? state.currentTime;
  const pct = hasDuration ? Math.min(100, Math.max(0, (sliderPos / state.duration) * 100)) : 0;
  const commit = () => {
    if (drag != null) {
      seek(drag);
      setDrag(null);
    }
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
      <div className="scrub" style={{ position: "relative" }}>
        <div className="scrub-fill" style={{ width: `${pct}%` }} />
        <div className="scrub-knob" style={{ left: `${pct}%` }} />
        <input
          type="range"
          data-testid="mini-seek"
          min={0}
          max={hasDuration ? state.duration : 0}
          step={0.1}
          value={hasDuration ? sliderPos : 0}
          disabled={!hasDuration}
          onChange={(e) => setDrag(Number(e.target.value))}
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
