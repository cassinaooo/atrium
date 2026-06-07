"use client";

import { useState } from "react";
import { usePlayer } from "@/context/PlayerProvider";
import { currentPosition, formatPlayerStatus } from "@/lib/player-status";

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

// Global playback bar. Mounted by PlayerProvider; renders nothing until a queue
// is active. Pared down to just play/pause + seek (no prev/next/paragraph
// controls); the status line reads "{title} - {current}/{total}".
export default function MiniPlayer() {
  const { state, toggle, seek } = usePlayer();
  const [drag, setDrag] = useState<number | null>(null);

  const track = state.tracks[state.currentIndex];
  if (!track) return null;

  const pos = currentPosition(state.tracks, state.currentIndex);
  const hasDuration = Number.isFinite(state.duration) && state.duration > 0;
  const sliderPos = drag ?? state.currentTime;
  const bufferedPct = hasDuration ? Math.min(100, (state.buffered / state.duration) * 100) : 0;
  const commit = () => {
    if (drag != null) {
      seek(drag);
      setDrag(null);
    }
  };

  return (
    <div
      data-testid="mini-player"
      // Horizontal padding respects the safe-area insets (and keeps a 1rem
      // minimum) so the play/pause button at the left never sits under the
      // rounded bottom corner on iOS; the bottom inset clears the home indicator.
      className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] shadow-[0_-2px_10px_rgba(0,0,0,0.06)] backdrop-blur"
    >
      <div className="mx-auto flex max-w-2xl items-center gap-3">
        {/* Play / pause — ~30% smaller than before (was h-12). */}
        <button
          type="button"
          data-testid="mini-play"
          onClick={toggle}
          aria-label={state.isPlaying ? "Pause" : "Play"}
          className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-blue-600 text-base text-white active:bg-blue-700"
        >
          {state.isPlaying ? "⏸" : "▶"}
        </button>

        <div className="min-w-0 flex-1">
          {/* Status: "{title} - {current}/{total}". The title truncates (CSS) so
              the counter — appended as a non-shrinking suffix — stays visible;
              i.e. the ellipsis lands before the dash. */}
          <div
            data-testid="mini-status"
            aria-label={pos ? formatPlayerStatus(pos) : track.title}
            className="flex items-center text-sm font-medium text-gray-900"
          >
            <span className="truncate">{pos ? pos.title : track.title}</span>
            {pos && (
              <span className="flex-shrink-0 whitespace-nowrap text-gray-500">
                {" - "}
                {pos.current}/{pos.total}
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="w-8 text-right text-[10px] tabular-nums text-gray-400">{fmt(sliderPos)}</span>
            <div className="relative flex-1">
              <div className="absolute left-0 top-1/2 h-1 w-full -translate-y-1/2 rounded-full bg-gray-200" />
              <div
                className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-gray-300"
                style={{ width: `${bufferedPct}%` }}
              />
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
                className="relative block w-full cursor-pointer appearance-none bg-transparent accent-blue-600 disabled:cursor-default"
              />
            </div>
            <span className="w-8 text-[10px] tabular-nums text-gray-400">{hasDuration ? fmt(state.duration) : "–:–"}</span>
          </div>
        </div>
      </div>

      {state.status === "error" && (
        <p data-testid="mini-error" className="mt-1 text-center text-xs text-red-600">
          Couldn&apos;t play this snippet.
        </p>
      )}
    </div>
  );
}
