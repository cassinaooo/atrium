"use client";

import { useState } from "react";
import { usePlayer } from "@/context/PlayerProvider";

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

// Global playback bar. Mounted by PlayerProvider; renders nothing until a queue
// is active. Sized for the Fold 6 portrait width.
export default function MiniPlayer() {
  const { state, canNext, canPrev, toggle, next, prev, seek } = usePlayer();
  const [drag, setDrag] = useState<number | null>(null);

  const track = state.tracks[state.currentIndex];
  if (!track) return null;

  const hasDuration = Number.isFinite(state.duration) && state.duration > 0;
  const pos = drag ?? state.currentTime;
  const bufferedPct = hasDuration ? Math.min(100, (state.buffered / state.duration) * 100) : 0;
  const commit = () => {
    if (drag != null) {
      seek(drag);
      setDrag(null);
    }
  };

  const btn = "flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-xl text-gray-700 disabled:opacity-30 active:bg-gray-100";

  return (
    <div
      data-testid="mini-player"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-gray-200 bg-white/95 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-2px_10px_rgba(0,0,0,0.06)] backdrop-blur"
    >
      <div className="mx-auto flex max-w-2xl items-center gap-2">
        <button type="button" data-testid="mini-prev" onClick={prev} disabled={!canPrev} aria-label="Previous" className={btn}>
          ⏮
        </button>
        <button
          type="button"
          data-testid="mini-play"
          onClick={toggle}
          aria-label={state.isPlaying ? "Pause" : "Play"}
          className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-blue-600 text-xl text-white active:bg-blue-700"
        >
          {state.isPlaying ? "⏸" : "▶"}
        </button>
        <button type="button" data-testid="mini-next" onClick={next} disabled={!canNext} aria-label="Next" className={btn}>
          ⏭
        </button>

        <div className="min-w-0 flex-1">
          <div data-testid="mini-title" className="truncate text-sm font-medium text-gray-900">
            {track.title}
          </div>
          <div className="mt-1 flex items-center gap-2">
            <span className="w-8 text-right text-[10px] tabular-nums text-gray-400">{fmt(pos)}</span>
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
                value={hasDuration ? pos : 0}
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
