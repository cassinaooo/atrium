"use client";

import React, { useRef } from "react";
import Link from "next/link";
import { usePlayer } from "@/proto/mock/player";
import { Play, Pause, Prev, Next } from "./icons";
import { fmtClock } from "./util";
import { brand } from "./brand";

export function MiniPlayer() {
  const p = usePlayer();
  const barRef = useRef<HTMLDivElement>(null);
  if (!p.track) return null;

  const dur = p.trackDuration();
  const pct = dur > 0 ? Math.min(100, (p.time / dur) * 100) : 0;
  const total = p.track.paragraphs.length;

  const scrub = (e: React.MouseEvent | React.TouchEvent) => {
    const bar = barRef.current;
    if (!bar) return;
    const rect = bar.getBoundingClientRect();
    const x = "touches" in e ? e.touches[0].clientX : (e as React.MouseEvent).clientX;
    const frac = Math.max(0, Math.min(1, (x - rect.left) / rect.width));
    p.seekWithinTrack(frac * dur);
  };

  return (
    <div className="mini" role="region" aria-label="Now playing">
      <div className="mini-row">
        <button className="mini-btn" onClick={p.toggle} aria-label={p.isPlaying ? "Pause" : "Play"}>
          {p.isPlaying ? <Pause className="" /> : <Play className="" />}
        </button>
        <Link href={`/read/${p.track.itemId}`} style={{ flex: 1, minWidth: 0 }}>
          <div className="mini-title">{p.track.title}</div>
          <div className="mini-sub">
            {brand.termText} {p.index + 1} of {total} · {p.isPlaying ? "reading aloud" : "paused"}
          </div>
        </Link>
        <button className="mini-step" onClick={p.prev} aria-label="Previous passage">
          <Prev className="" />
        </button>
        <button className="mini-step" onClick={p.next} aria-label="Next passage">
          <Next className="" />
        </button>
      </div>
      <div className="scrub" ref={barRef} onClick={scrub}>
        <div className="scrub-fill" style={{ width: `${pct}%` }} />
        <div className="scrub-knob" style={{ left: `${pct}%` }} />
      </div>
      <div className="time">
        <span>{fmtClock(p.time)}</span>
        <span>{fmtClock(dur)}</span>
      </div>
    </div>
  );
}
