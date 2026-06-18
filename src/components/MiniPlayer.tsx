"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { usePlayer } from "@/context/PlayerProvider";
import { currentPosition, formatPlayerStatus } from "@/lib/player-status";
import { nearestSnap, nearestSnapIndex } from "@/lib/sentence-seek";
import { trackEvent } from "@/lib/telemetry";
import { logSeek, seekInfo } from "@/lib/seek-debug";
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
  const { state, toggle, seek, play, next, prev, canNext, canPrev, seekUi, setSeekUi } = usePlayer();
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
  const scrubRef = useRef<HTMLDivElement>(null);
  const [scrubW, setScrubW] = useState(0); // measured bar-track width, to grid-align markers
  const dragRef = useRef<number | null>(null);
  const lastScrubIdx = useRef<number>(-1); // last sentence logged during a drag (dedupe)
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

  // Measure the scrub track width so sentence markers can snap to the SAME 8px
  // bar grid the rest of the seek UI uses (rounding their px offset to /8) —
  // otherwise a percentage-based marker lands between bars and reads as misaligned.
  useEffect(() => {
    if (!show) return;
    const el = scrubRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setScrubW(el.clientWidth));
    ro.observe(el);
    setScrubW(el.clientWidth);
    return () => ro.disconnect();
  }, [show]);

  if (!show) return null;

  const pos = currentPosition(state.tracks, state.currentIndex);
  const hasDuration = Number.isFinite(state.duration) && state.duration > 0;
  const sliderPos = drag ?? state.currentTime;
  const pct = hasDuration ? Math.min(100, Math.max(0, (sliderPos / state.duration) * 100)) : 0;
  // The seeker moves in SENTENCE chunks ("chapter stops"): snap the raw drag to
  // the current clip's sentence-start times the reading view published, and tell
  // the reading view which sentence is under the scrubber so it can light it up.
  const snaps = seekUi.snaps;
  // LOADING: we don't yet know the clip's final length (cold stream, duration still
  // expanding) OR a seek is being prepared. While loading we can't place a
  // meaningful playhead, so: hide the knob, disable the seeker, breathe the bars,
  // spinner on play, and say what we're doing — "fetching" (cache hit, downloading
  // the stored clip) vs "rendering" (cold TTS synthesis).
  const loading = !!track && (!state.durationFinal || seekUi.rendering);
  const loadingWord = state.cached ? "fetching" : "rendering";
  const seekDisabled = loading || !hasDuration;
  // Instrument the scrubber gesture (touch → drag → release) with the sentence
  // under the seeker, so a drag-seek is replayable like a text tap. seg + the clip
  // hash come from the current track (the hash is the URL's ?v= cache token);
  // sentence text goes to the local log only, never Sentry.
  const scrubLog = (phase: "touch" | "drag" | "release", sentence: number, targetSec: number) => {
    if (sentence < 0) return; // no sentence data (non-snippet audio) — nothing to map
    const tr = state.tracks[state.currentIndex];
    const seg = tr?.segmentIndex ?? -1;
    let clip: string | undefined;
    try {
      clip = new URL(tr!.url, location.href).searchParams.get("v") ?? undefined;
    } catch {
      /* relative URL parse guard */
    }
    const frac = state.duration > 0 ? targetSec / state.duration : undefined;
    const common = { seg, sentence, phase, target: targetSec, duration: state.duration, frac };
    trackEvent("seek.scrub", { info: seekInfo({ ...common, clip }), ...common, clip: clip ?? null });
    let text: string | undefined;
    try {
      text =
        document.querySelector(`[data-testid="seg-${seg}"] [data-sentence="${sentence}"]`)?.textContent?.trim() ||
        undefined;
    } catch {
      /* DOM query guard */
    }
    logSeek({
      kind: phase === "touch" ? "scrub-touch" : phase === "drag" ? "scrub-drag" : "scrub-commit",
      seg, sentence, frac, clip, text, target: targetSec, duration: state.duration,
    });
  };

  const scrubStart = () => {
    if (!snaps.length) return;
    const i = nearestSnapIndex(snaps, state.currentTime);
    lastScrubIdx.current = i;
    scrubLog("touch", i, snaps[i] ?? state.currentTime);
  };
  const onDrag = (raw: number) => {
    const snapped = snaps.length ? nearestSnap(snaps, raw) : raw;
    setDrag(snapped);
    const i = snaps.length ? nearestSnapIndex(snaps, raw) : null;
    setSeekUi({ previewSentence: i });
    // Log a drag step only when the snapped sentence CHANGES — bounds it to ~one
    // event per sentence crossed, not per pixel.
    if (i != null && i !== lastScrubIdx.current) {
      lastScrubIdx.current = i;
      scrubLog("drag", i, snapped);
    }
  };
  const commit = () => {
    if (drag != null) {
      if (snaps.length) scrubLog("release", nearestSnapIndex(snaps, drag), drag);
      seek(drag);
      play(); // "let go, and it reads from there"
      setDrag(null);
    }
    lastScrubIdx.current = -1;
    setSeekUi({ previewSentence: null });
  };

  return (
    <div data-testid="mini-player" className="mini" role="region" aria-label="Now playing">
      <div className="mini-row">
        <button
          type="button"
          data-testid="mini-play"
          onClick={toggle}
          disabled={loading}
          aria-label={loading ? loadingWord : state.isPlaying ? "Pause" : "Play"}
          aria-busy={loading || undefined}
          className="mini-btn"
        >
          {/* No play/pause while nothing's playing yet — spinner until audio starts. */}
          {loading ? <span className="mini-spinner" aria-hidden /> : state.isPlaying ? <Pause /> : <Play />}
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
          <div className="mini-sub">{loading ? loadingWord : state.isPlaying ? "reading aloud" : "paused"}</div>
        </div>

        <button type="button" className="mini-step" onClick={prev} disabled={!canPrev} aria-label="Previous">
          <Prev />
        </button>
        <button type="button" className="mini-step" onClick={next} disabled={!canNext} aria-label="Next">
          <Next />
        </button>
      </div>

      {/* Waveform seek bar. LOADING (no final length / preparing a seek): the bars
          breathe a grey→black sweep, no knob, seeker disabled. STABLE: dark-grey
          played bars over light-grey unplayed, black sentence markers, bronze knob. */}
      <div
        ref={scrubRef}
        className={`scrub${loading ? " scrub-loading" : ""}`}
        data-testid="scrub"
        data-loading={loading || undefined}
        style={{ position: "relative" }}
      >
        {/* fill/knob positions are driven imperatively by the rAF loop above
            (read live audio time @60fps); rendered only when we have a real
            position to show. */}
        {!loading && <div ref={fillRef} className="scrub-fill" style={{ width: `${pct}%` }} />}
        {/* Sentence-start markers — only when the clip actually has MULTIPLE
            sentence chunks. A single-chunk paragraph (one sentence, or short
            sentences merged to one by the chunk floor) has no internal boundaries,
            so a lone marker at 0% would be noise. */}
        {!loading &&
          hasDuration &&
          snaps.length > 1 &&
          snaps.map((s, i) => {
            const frac = Math.min(1, Math.max(0, s / state.duration));
            // Snap to the 8px bar grid once we've measured the track; until then
            // fall back to a plain percentage so markers still render on first paint.
            const left = scrubW > 0 ? `${Math.round((frac * scrubW) / 8) * 8}px` : `${frac * 100}%`;
            return <div key={i} className="scrub-marker" style={{ left }} />;
          })}
        {!loading && <div ref={knobRef} className="scrub-knob" style={{ left: `${pct}%` }} />}
        <input
          type="range"
          data-testid="mini-seek"
          min={0}
          max={hasDuration ? state.duration : 0}
          step={0.1}
          value={hasDuration ? sliderPos : 0}
          disabled={seekDisabled}
          onPointerDown={scrubStart}
          onChange={(e) => onDrag(Number(e.target.value))}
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
            cursor: seekDisabled ? "default" : "pointer",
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
