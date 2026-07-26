"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { usePlayer } from "@/context/PlayerProvider";
import { currentPosition } from "@/lib/player-status";
import { snapIndexBiased, nearestSnapBiased, classifyScrubGesture } from "@/lib/sentence-seek";
import { passageOwnsTrack } from "@/lib/snippet-audio";
import { trackEvent } from "@/lib/telemetry";
import { haptic } from "@/lib/haptics";
import { logSeek, seekInfo } from "@/lib/seek-debug";
import { Play, Pause } from "./atrium-icons";

// Render a playback rate as its player-control label: "1×", "1.25×", "1.5×",
// "2×", "3×". Trailing-zero-free (Number formatting) so 1.5 is "1.5×", not
// "1.50×".
function fmtRate(rate: number): string {
  return `${rate}×`;
}

function fmt(s: number): string {
  if (!Number.isFinite(s) || s < 0) return "0:00";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

// Reading-screen only: the docked player shows on `/passages/<id>` (the reading
// view) — never on `/passages/new` / `…/edit` or any tab — so it can't cover the
// Collection FAB. Returns the passage id when on a reading route, else null.
function readingPassageId(pathname: string): string | null {
  const m = pathname.match(/^\/passages\/([^/]+)$/);
  return m && m[1] !== "new" ? m[1] : null;
}

// Docked waveform player (`.mini`). Pinned flush to the viewport bottom so a
// collapsing mobile toolbar can't clip it. Round accent play/pause on the left,
// title + sub taking the middle, a same-size (square) playback-SPEED button on
// the right (cycles 1×…3×), and a waveform seek bar below (played = solid ink,
// unplayed = faded ink, bronze seeker). Mounted by PlayerProvider; renders
// nothing until a
// queue is active AND we're on the reading screen.
export default function MiniPlayer() {
  const { state, clock, toggle, play, pause, fade, playbackRate, cyclePlaybackSpeed, seekUi, setSeekUi, scrubCommit, clipTime } = usePlayer();
  const [drag, setDrag] = useState<number | null>(null);
  const pathname = usePathname();
  // The per-clip playhead now lives in the out-of-React clock store, not player state.
  // Subscribe here (this small component is the only one that re-renders on a tick) so
  // the readout / <input> / aria stay live; the knob itself is drawn by the rAF below.
  const clockTime = useSyncExternalStore(clock.subscribe, clock.getTime, clock.getTime);

  // Smooth the seeker. The engine reports PER-CLIP time via the clock store
  // (`clockTime`) on `timeupdate` (~4Hz) — and we must use that, not the raw <audio>
  // element, because the gapless engine plays the whole queue from one
  // MediaSource (the element's currentTime/duration is the global timeline, often
  // Infinity). So a rAF loop reads the engine's real per-clip time each frame
  // (clipTime) and moves the fill/knob imperatively at 60fps.
  const fillRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<HTMLDivElement>(null);
  const [scrubW, setScrubW] = useState(0); // measured bar-track width, to grid-align markers
  const lastScrubIdx = useRef<number>(-1); // last sentence logged during a drag (dedupe)
  const durRef = useRef(0);
  // The engine's real per-clip time, mirrored so the once-mounted rAF reads the
  // latest closure without re-subscribing (clipTime is recreated each render).
  const clipTimeRef = useRef(clipTime);
  useEffect(() => {
    clipTimeRef.current = clipTime;
  });
  // Batched drag instrumentation: buffer every %-change while dragging and flush
  // ONE summary log every ~200ms (so we can replay the gesture without flooding).
  const dragSamplesRef = useRef<Array<{ pct: number; bar: number; s: number }>>([]);
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const wasPlayingRef = useRef(false); // play state when the drag began (restore on a no-move release)
  const downAtRef = useRef(0); // pointer-down time: an AT-injected tap releases in <25ms (round 8)
  // Gesture kinematics for the tap-vs-drag classifier — these survive the 200ms
  // flush (dragSamplesRef is emptied each flush, so it can't be used for the count).
  const downPctRef = useRef(0); // bar % at pointer-down
  const dragCountRef = useRef(0); // onDrag updates this gesture
  const maxMovedPctRef = useRef(0); // greatest |Δ%| reached from the down point
  // True only BETWEEN pointer-down (scrubStart) and release (commit). A range input
  // fires a `change` (→ onDrag) on RELEASE, AFTER pointerup — so onDrag would re-set
  // `drag` right after commit cleared it, stranding `drag` non-null forever (knob +
  // time then pinned to that stale value while audio plays; only a reload clears it).
  // Gate onDrag on this so a post-release change is ignored.
  const gestureActiveRef = useRef(false);
  // The current SNAPPED drag target (s) while holding the bar, mirrored for the rAF.
  const dragRef = useRef<number | null>(null);
  useEffect(() => {
    dragRef.current = drag;
  }, [drag]);
  // After a release, briefly HOLD the knob at the seek target until the audio playhead
  // converges to it — else the rAF would draw the pre-seek position for the ~2 frames
  // before the seek lands (a visible backward flicker at release). Clears on convergence
  // or a short safety timeout; only masks the hand-off, nothing more.
  const releaseHoldRef = useRef<{ target: number; at: number } | null>(null);
  useEffect(() => {
    durRef.current = state.duration;
  }, [state.duration]);

  const track = state.tracks[state.currentIndex];
  // Scope the docked player to the passage on screen: show it only when the active
  // queue belongs to THIS passage — never bleed passage A's player onto passage B.
  // A passage with no queue (no resume point, not playing) gets no player.
  const passageId = readingPassageId(pathname);
  const show = !!track && passageId != null && passageOwnsTrack(track.groupId, passageId);

  // The knob rAF only needs to run while the position is MOVING: during playback, or
  // while dragging the bar (preview follows the finger). When paused & not dragging the
  // position is static — the fill/knob are drawn by the React render below (sliderPos),
  // which updates via the clock subscription if a paused seek moves the playhead. This
  // keeps a docked-but-paused passage from burning a 60fps loop that redraws the same
  // pixel every frame.
  const knobRafActive = show && (state.isPlaying || drag != null);
  useEffect(() => {
    if (!knobRafActive) return;
    let raf = 0;
    const tick = () => {
      const dur = durRef.current;
      // The knob + fill are the ACTUAL audio position, read straight from the engine
      // each frame (engine.currentClipTime → el.currentTime mapped per clip). No
      // sampling/extrapolation/caps — it's the real thing at 60fps, so it can never
      // disagree with what's playing or stall behind a flaky `timeupdate`.
      const real = Math.max(0, Math.min(dur || 0, clipTimeRef.current()));
      // While HOLDING the bar, the knob + fill instead PREVIEW where a release will
      // land — the SNAPPED seek target (dragRef, already snapped to a marker, so it
      // steps in discrete chapter-stops). The knob never controls anything; the bar's
      // pointer is the control.
      let t: number;
      if (dragRef.current != null) {
        t = Math.max(0, Math.min(dur || 0, dragRef.current));
      } else if (releaseHoldRef.current != null) {
        // Just released: pin the target until the audio playhead reaches it (no backward
        // flicker), then hand off to the live position. Safety timeout so it can't stick.
        const { target, at } = releaseHoldRef.current;
        if (Math.abs(real - target) < 0.4 || performance.now() - at > 2000) {
          releaseHoldRef.current = null;
          t = real;
        } else {
          t = Math.max(0, Math.min(dur || 0, target));
        }
      } else {
        t = real;
      }
      const p = dur > 0 ? (t / dur) * 100 : 0;
      if (fillRef.current) fillRef.current.style.width = `${p}%`;
      if (knobRef.current) knobRef.current.style.left = `${p}%`;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [knobRafActive]);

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

  // Never leak the drag-flush interval (e.g. unmount mid-drag).
  useEffect(() => () => {
    if (flushTimerRef.current != null) clearInterval(flushTimerRef.current);
  }, []);

  if (!show) return null;

  const pos = currentPosition(state.tracks, state.currentIndex);
  const hasDuration = Number.isFinite(state.duration) && state.duration > 0;
  // `sliderPos` is the SNAPPED drag target while holding, else the audio position —
  // which is exactly what the rAF draws (dragRef ?? audioLive), so the React first-paint
  // value matches the imperative one (no flicker). Feeds the fill/knob + the time readout
  // + the invisible <input> control.
  const sliderPos = drag ?? clockTime;
  const pct = hasDuration ? Math.min(100, Math.max(0, (sliderPos / state.duration) * 100)) : 0;
  // The seeker moves in SENTENCE chunks ("chapter stops"): snap the raw drag to
  // the current clip's sentence-start times the reading view published, and tell
  // the reading view which sentence is under the scrubber so it can light it up.
  const snaps = seekUi.snaps;
  // Asymmetric first-interval snap (seg0↔seg1 75/25) in alignment mode; symmetric (0.5)
  // otherwise — keeps estimate-mode snapping byte-for-byte unchanged.
  const snapBias = seekUi.biasedSnap ? 0.75 : 0.5;
  // LOADING: we don't yet know the clip's final length (cold stream, duration still
  // expanding) OR a seek is being prepared. While loading we can't place a
  // meaningful playhead, so: hide the knob, disable the seeker, breathe the bars,
  // spinner on play, and say what we're doing — "fetching" (cache hit, downloading
  // the stored clip) vs "rendering" (cold TTS synthesis).
  const loading = !!track && (!state.durationFinal || seekUi.rendering);
  // Show the real clip time only once the paragraph has SETTLED (its alignment landed
  // / poll gave up / alignment off) AND we're not mid-load — otherwise "--:--", so a
  // freshly-active cold paragraph never flashes an estimated time that then shifts
  // when alignment arrives (#128). `settled` rides on seekUi from the reading view.
  const timeReady = !loading && seekUi.settled;
  const loadingWord = state.cached ? "fetching" : "rendering";
  // Disable seeking until the clip is SEEKABLE: every sentence start is at least
  // "derived" so the snap targets are meaningful (the progressive-trust scrubber — the
  // markers then re-derive toward the certain times as alignment lands). In estimate mode
  // `seekable` defaults true, so this is the old immediate-enable behaviour.
  const seekDisabled = loading || !hasDuration || !seekUi.seekable;
  // seg + clip hash for the current track (the hash is the URL's ?v= cache token).
  const trackMeta = (): { seg: number; clip?: string } => {
    const tr = state.tracks[state.currentIndex];
    let clip: string | undefined;
    try {
      clip = tr ? new URL(tr.url, location.href).searchParams.get("v") ?? undefined : undefined;
    } catch {
      /* relative URL parse guard */
    }
    return { seg: tr?.segmentIndex ?? -1, clip };
  };
  const pctOf = (sec: number) => (state.duration > 0 ? Math.min(100, Math.max(0, (sec / state.duration) * 100)) : 0);
  // Which 8px grid bar a % maps to (the visual tick under the seeker) — for the logs.
  const barOf = (p: number) => (scrubW > 0 ? Math.round((p / 100) * (scrubW / 8)) : -1);

  // Instrument the scrubber gesture with %-of-bar + grid-bar + sentence #, so a
  // drag-seek is replayable. touch/release log one event each; drag is BATCHED
  // (flushed every ~200ms) so a fast drag doesn't flood the logs. (Text → local
  // window.__seekLog only.)
  const scrubLog = (phase: "touch" | "release", sentence: number, targetSec: number) => {
    const { seg, clip } = trackMeta();
    if (sentence < 0) return;
    const p = pctOf(targetSec);
    const frac = state.duration > 0 ? targetSec / state.duration : undefined;
    const common = { seg, sentence, phase, target: targetSec, duration: state.duration, frac, pct: p, bar: barOf(p) };
    trackEvent("seek.scrub", { info: seekInfo({ ...common, clip }), ...common, clip: clip ?? null });
    let text: string | undefined;
    try {
      text =
        document.querySelector(`[data-testid="seg-${seg}"] [data-sentence="${sentence}"]`)?.textContent?.trim() ||
        undefined;
    } catch {
      /* DOM query guard */
    }
    logSeek({ kind: phase === "touch" ? "scrub-touch" : "scrub-commit", seg, sentence, frac, clip, text, target: targetSec, duration: state.duration });
  };

  // Log a finished gesture CLASSIFIED as a tap (a bare grab or a single click-to-jump
  // on the bar — both seek to the snapped sentence). Carries the kinematics that drove
  // the classification so a misclassification is debuggable from the logs.
  const scrubTapLog = (sentence: number, targetSec: number) => {
    const { seg, clip } = trackMeta();
    if (sentence < 0) return;
    const p = pctOf(targetSec);
    const frac = state.duration > 0 ? targetSec / state.duration : undefined;
    const movedPct = Math.round(maxMovedPctRef.current);
    const dragSamples = dragCountRef.current;
    const info =
      seekInfo({ seg, sentence, phase: "tap", target: targetSec, duration: state.duration, frac, pct: p, bar: barOf(p), clip }) +
      ` moved=${movedPct} samples=${dragSamples}`;
    trackEvent("scrub.tap", { info, seg, sentence, target: targetSec, frac, pct: p, bar: barOf(p), movedPct, dragSamples, clip: clip ?? null });
  };

  // Flush the buffered drag samples as ONE event: the %/bar swept and the sentences
  // crossed in this ~200ms window (the detailed trail goes to window.__seekLog).
  const flushDrag = () => {
    const samples = dragSamplesRef.current;
    if (!samples.length) return;
    dragSamplesRef.current = [];
    const { seg, clip } = trackMeta();
    const first = samples[0];
    const last = samples[samples.length - 1];
    const sentences = [...new Set(samples.map((x) => x.s))].join(",");
    const info = `phase=drag n=${samples.length} pct=${first.pct.toFixed(0)}>${last.pct.toFixed(0)} bar=${first.bar}>${last.bar} s=${sentences}` + (clip ? ` clip=${clip}` : "");
    trackEvent("seek.scrub", { info, phase: "drag", seg, sentence: last.s, pct: last.pct, bar: last.bar, clip: clip ?? null });
    logSeek({ kind: "scrub-drag", seg, sentence: last.s, frac: last.pct / 100, clip, text: samples.map((x) => x.pct.toFixed(0)).join(" ").slice(0, 80), duration: state.duration });
  };

  const scrubStart = () => {
    if (!snaps.length) return;
    gestureActiveRef.current = true; // a real gesture began (pointer is down)
    downAtRef.current = performance.now();
    // Haptic on CONTACT (pointer-down) — grabbing the scrubber begins a seek (a
    // state change), so it's `hard`, like every other state-changing pointer-down.
    // Fires for both a bar tap and a hold, so we don't have to tell them apart.
    // (The scrubber is an <input type=range>, excluded from the global listener, so
    // this is the only buzz on grab — no double-up.)
    haptic("hard");
    // Pause + fade the currently-playing audio while you hold the seeker, and tell
    // the reading view we're SEEKING (it fast-follows the previewed sentence).
    wasPlayingRef.current = state.isPlaying;
    fade(0, 100);
    pause();
    const i = snapIndexBiased(snaps, clockTime, snapBias);
    lastScrubIdx.current = i;
    // Seed the tap/drag classifier for this gesture.
    downPctRef.current = pctOf(snaps[i] ?? clockTime);
    dragCountRef.current = 0;
    maxMovedPctRef.current = 0;
    // Enter seeking mode. CLEAR previewSentence (don't seed it from the playhead:
    // right after a prior seek the clock playhead still lags, so seeding would flash
    // a stale sentence on a quick re-grab) — the first onDrag sets it from the finger.
    // Clearing also drops any leftover preview from a gesture that didn't clean up.
    setSeekUi({ seeking: true, previewSentence: null });
    scrubLog("touch", i, snaps[i] ?? clockTime);
    dragSamplesRef.current = [];
    if (flushTimerRef.current == null && typeof setInterval === "function") {
      flushTimerRef.current = setInterval(flushDrag, 200);
    }
  };
  const onDrag = (raw: number) => {
    // Ignore a `change` that fires after the gesture ended (the range input's
    // release `change`) — else it re-sets `drag` after commit cleared it (stuck knob).
    if (!gestureActiveRef.current) return;
    const snapped = snaps.length ? nearestSnapBiased(snaps, raw, snapBias) : raw;
    setDrag(snapped);
    const i = snaps.length ? snapIndexBiased(snaps, raw, snapBias) : null;
    setSeekUi({ previewSentence: i });
    // Track kinematics for the classifier (every onDrag, not just snapped ones).
    const pMoved = pctOf(snapped);
    dragCountRef.current += 1;
    maxMovedPctRef.current = Math.max(maxMovedPctRef.current, Math.abs(pMoved - downPctRef.current));
    if (i != null) {
      // Crossing into a new marker = a "bump" — each sentence stop feels detented.
      // The subtlest level. SKIP the very first move (dragCountRef === 1): a bar
      // click-to-jump's single onChange already buzzed `hard` on pointer-down.
      if (i !== lastScrubIdx.current && dragCountRef.current > 1) haptic("soft");
      lastScrubIdx.current = i;
      dragSamplesRef.current.push({ pct: pMoved, bar: barOf(pMoved), s: i }); // batched (flushDrag)
    }
  };
  const commit = () => {
    if (flushTimerRef.current != null) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    flushDrag();
    // AT-injected tap (device round 8): TalkBack activates its focused paragraph
    // by injecting a touch tap at that node's visible center — which lands HERE
    // when the paragraph is scrolled under the docked player. A sub-human press
    // (<25ms, no drag — real grabs are 50ms+) is never a deliberate scrub: UNDO
    // this gesture's pause/fade and let SnippetView's document-level rescue
    // route the trailing click to the paragraph's toggle.
    if (performance.now() - downAtRef.current < 25 && dragCountRef.current === 0) {
      trackEvent("scrub.at_tap", { t: Math.round(performance.now() - downAtRef.current) });
      if (wasPlayingRef.current) {
        play();
        fade(1, 150);
      }
      gestureActiveRef.current = false;
      lastScrubIdx.current = -1;
      setSeekUi({ previewSentence: null, seeking: false });
      return;
    }
    const kind = classifyScrubGesture({ movedPct: maxMovedPctRef.current, dragSamples: dragCountRef.current });
    if (drag != null && snaps.length) {
      const i = snapIndexBiased(snaps, drag, snapBias);
      scrubLog("release", i, drag);
      // A click-to-jump (the thumb jumped to the tap point in one onChange) reads as a
      // TAP — name it explicitly; a multi-frame sweep is logged only via seek.scrub.
      if (kind === "tap") scrubTapLog(i, drag);
      // Hold the knob at the released target until the audio playhead lands there, so it
      // doesn't flash the pre-seek position for a frame between setDrag(null) and the seek.
      releaseHoldRef.current = { target: drag, at: performance.now() };
      setDrag(null);
      // Play the released/tapped sentence EXACTLY as a text tap would (seek +
      // postSeekHold + fade back in, or the deferred resolver) — the reading view owns it.
      scrubCommit(i);
    } else if (wasPlayingRef.current) {
      // A bare grab (the value never changed): a tap on the current position — log it
      // then just undo the pause/fade we applied on start (nothing to seek to).
      if (snaps.length) scrubTapLog(snapIndexBiased(snaps, clockTime, snapBias), clockTime);
      play();
      fade(1, 150);
    }
    gestureActiveRef.current = false; // gesture over — ignore any trailing release `change`
    lastScrubIdx.current = -1;
    setSeekUi({ previewSentence: null, seeking: false });
  };

  return (
    // aria-hidden + tabIndex=-1 on every control: the docked player is a
    // POINTER-ONLY surface. For an AT user the paragraph stops ARE the player
    // (focus pauses, activation toggles), and the one spoken loading state
    // lives in PlayerStateAnnouncer — announcing/focusing this bar would only
    // add stops and chatter between the reading paragraphs and their audio.
    <div data-testid="mini-player" className="mini" aria-hidden="true">
      <div className="mini-row">
        <button
          type="button"
          data-testid="mini-play"
          onClick={toggle}
          disabled={loading}
          aria-label={loading ? loadingWord : state.isPlaying ? "Pause" : "Play"}
          aria-busy={loading || undefined}
          tabIndex={-1}
          className="mini-btn"
        >
          {/* No play/pause while nothing's playing yet — spinner until audio starts. */}
          {loading ? <span className="mini-spinner" aria-hidden /> : state.isPlaying ? <Pause /> : <Play />}
        </button>

        <div className="min-w-0" style={{ flex: 1, minWidth: 0 }}>
          {/* Status: "{title} - {current}/{total}" (the counter is a non-shrinking
              suffix so the title's ellipsis lands before the dash). */}
          {/* aria-label stays the TRACK TITLE, not the ticking position readout:
              a per-tick label change is announced as chatter by screen readers
              (screen-reader-validation.md, finding 4). The position is in the
              scrubber's aria-valuetext where SR users expect to query it. */}
          <div
            data-testid="mini-status"
            aria-label={track.title}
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
          {/* Visible status word only. Its old sr-only live-region twin is gone:
              "paused" is obvious from the silence itself, and the loading words
              are spoken by PlayerStateAnnouncer (2s throttle) — the one live
              region for player state. */}
          <div className="mini-sub">
            {loading ? loadingWord : state.isPlaying ? "reading aloud" : "paused"}
          </div>
        </div>

        {/* Speed control: a circle the exact size of the play button, on the far
            right (title/count take the reclaimed space of the old prev/next
            arrows). Tapping cycles 1× → 1.25× → 1.5× → 2× → 3× and wraps. */}
        <button
          type="button"
          data-testid="mini-speed"
          onClick={cyclePlaybackSpeed}
          aria-label={`Playback speed ${fmtRate(playbackRate)}`}
          tabIndex={-1}
          className="mini-speed"
        >
          {fmtRate(playbackRate)}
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
        {/* Knob: previews the snapped seek target while holding (where a release lands),
            echoes the audio otherwise. rAF keeps `left` live; pct is the first paint. */}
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
          tabIndex={-1}
          // Speak the position as time ("1:04 of 3:20"), not the raw seconds the
          // value/max would otherwise announce.
          aria-valuetext={hasDuration ? `${fmt(sliderPos)} of ${fmt(state.duration)}` : "loading"}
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
        <span>{timeReady ? fmt(sliderPos) : "--:--"}</span>
        <span>{timeReady && hasDuration ? fmt(state.duration) : "--:--"}</span>
      </div>

      {state.status === "error" && (
        <p data-testid="mini-error" role="alert" style={{ marginTop: 6, textAlign: "center", fontSize: 12, color: "var(--danger)" }}>
          Couldn&apos;t play this passage.
        </p>
      )}
    </div>
  );
}
