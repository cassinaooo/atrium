"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Snippet } from "@/lib/snippets-db";
import { usePlayer } from "@/context/PlayerProvider";
import { useShare } from "@/context/ShareProvider";
import { useConfirm } from "@/context/ConfirmProvider";
import { snippetAudioUrl, segmentTracks } from "@/lib/snippet-audio";
import { segmentMarkdown } from "@/lib/markdown-segments";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { cleanupRefined } from "@/lib/refine-prompt";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent, captureError } from "@/lib/telemetry";
import { useSpokenScroll } from "@/hooks/useSpokenScroll";
import { wrapSentencesHtml } from "@/lib/wrap-sentences";
import { sentenceStartFraction, sentenceStartFractions } from "@/lib/sentence-split";
import { evalSeekResolve } from "@/lib/sentence-seek";
import { logSeek } from "@/lib/seek-debug";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import { Play, Pause, Sparkle, Share, ArchiveDown, Trash, Pencil, Clock } from "./atrium-icons";

interface Segment {
  html: string; // server-rendered + sanitized HTML for this paragraph
  audioVersion: string; // content hash of this paragraph's spoken text
}

// The snippet reading view, with "Refine with LLM" DISSOLVED INTO IT (no
// separate tab): tapping ✨ Refine streams the TTS-prepped markdown inline in
// the same reading layout, and on completion it AUTO-APPLIES (persists
// refined_markdown) — from then on the standard, polished paragraph
// queue/highlight/tap interaction takes over by construction. Review-before-
// commit is replaced by instant lossless Revert (body_markdown is never
// touched), plus "Refine further" to iterate with new instructions.
//
// While streaming, completed sections are tappable via the preview TTS route,
// which synthesizes into the SAME content-addressed cache the applied
// snippet's paragraph queue will hit — preview listening pre-warms playback.

type RefinePhase = "idle" | "panel" | "streaming" | "applying" | "error";

const nowMs = (): number => (typeof performance !== "undefined" ? performance.now() : 0);

export default function SnippetView({
  snippet,
  renderedHtml,
  audioVersion,
  segments,
}: {
  snippet: Snippet;
  renderedHtml: string;
  // Content hash of the spoken text — used as the audio URL's cache-busting
  // token so the browser caches the clip until the snippet's content changes.
  audioVersion: string;
  // Per-paragraph blocks (rendered HTML + audio version), aligned 1:1 with the
  // audio tracks. Empty for a snippet with no spoken content.
  segments: Segment[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const title = snippet.title || "Untitled snippet";

  // Playback is owned by the global PlayerProvider (one shared <audio> + the
  // persistent MiniPlayer). Play enqueues this snippet's PARAGRAPHS as a queue
  // so you can listen piece-by-piece, with the current paragraph highlighted
  // below (current track index === highlighted paragraph).
  const { state, playQueue, playSnippet, goTo, toggle, play: resume, pause, seek, fade, setSeekUi, previewSentence } =
    usePlayer();
  const { openShare } = useShare();
  const confirm = useConfirm();

  // Stable across player-state (timeupdate) re-renders so the memoized reading
  // body below isn't invalidated four times a second.
  const tracks = useMemo(
    () => segmentTracks(snippet.id, title, segments),
    [snippet.id, title, segments]
  );

  // ----- Refine state ------------------------------------------------------
  const [phase, setPhase] = useState<RefinePhase>("idle");
  const [instructions, setInstructions] = useState("");
  // When iterating ("Refine further"), the run's base is the CURRENT refined
  // text instead of the canonical body.
  const [iterate, setIterate] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [refineError, setRefineError] = useState<string | null>(null);
  const [loadingSeg, setLoadingSeg] = useState<number | null>(null);
  const promptVersionRef = useRef<string>("unknown");
  const appliedTextRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refining = phase === "streaming" || phase === "applying" || phase === "error";

  // Streamed sections (re-segmented per chunk). While streaming, the LAST one
  // is usually mid-generation — only the ones before it are complete/playable.
  const streamSegments = useMemo(
    () => (streamText ? segmentMarkdown(streamText) : []),
    [streamText]
  );
  const completeCount =
    phase === "streaming" ? Math.max(0, streamSegments.length - 1) : streamSegments.length;

  // Once router.refresh() delivers the snippet with OUR applied text, hand
  // over to the standard server-rendered view (no flicker in between).
  useEffect(() => {
    // appliedTextRef must be NON-NULL: before the PATCH resolves it's null,
    // and on an unrefined snippet refined_markdown is null too — comparing
    // null === null would hand over to the (stale) server view mid-apply.
    if (
      phase === "applying" &&
      appliedTextRef.current != null &&
      appliedTextRef.current === snippet.refined_markdown
    ) {
      appliedTextRef.current = null;
      setStreamText("");
      setPhase("idle");
    }
  }, [phase, snippet.refined_markdown]);

  // Which paragraph is playing right now — drives highlight + auto-scroll.
  // Reading mode keys on the snippet's track group; streamed preview sections
  // key on their own group (same mechanism, so the highlight persists).
  const previewGroup = `refine-preview:${snippet.id}`;
  const currentTrack = state.tracks[state.currentIndex];
  const activeSegment =
    currentTrack?.groupId === snippet.id ? currentTrack.segmentIndex ?? null : null;
  const activeStreamSeg =
    currentTrack?.groupId === previewGroup ? currentTrack.segmentIndex ?? null : null;

  // Follow playback at SENTENCE granularity: highlight the spoken sentence within
  // its paragraph (dimming its mates) and smoothly track it down the page. The
  // active sentence is estimated from per-paragraph playback time — the TTS engine
  // returns no word timestamps (see useSpokenScroll / sentence-split).
  //
  // Sentences are wrapped in <span data-sentence=k> CLIENT-side (DOMParser) after
  // mount: rendering the original HTML first keeps SSR/hydration in sync, then we
  // swap in the wrapped HTML so the spans live in React's tree and survive
  // re-renders (mutating dangerouslySetInnerHTML directly gets clobbered).
  const bodyRef = useRef<HTMLDivElement>(null);
  const contentKey = useMemo(() => segments.map((s) => s.audioVersion).join("|"), [segments]);
  const [wrapped, setWrapped] = useState<{ html: string; weights: number[] }[] | null>(null);
  useEffect(() => {
    // Client-only by necessity: DOMParser is browser-only AND the wrapped markup
    // must differ from the SSR HTML, so computing it during render would cause a
    // hydration mismatch — deferring to a post-mount setState is the correct shape.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWrapped(segments.length ? segments.map((s) => wrapSentencesHtml(s.html)) : null);
    // contentKey already captures the only relevant change in `segments`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  // Sentence-level seeking. Tapping a sentence seeks audio to that sentence's
  // ESTIMATED start time within its paragraph (same per-paragraph-progress model
  // as the highlight). When we already have that paragraph's audio it's an instant
  // seek; otherwise we PIN the highlight there, FADE the audio (not a hard stop),
  // keep buffering, and resume at the right spot once the clip is fully buffered
  // (so its duration — hence the sentence start time — is final). Single-slot
  // queue: tapping again replaces the pending target. The scrubber mirrors all of
  // this — it snaps to sentence starts and shows a "rendering" state while we wait.
  const [seekOverride, setSeekOverride] = useState<{ segment: number; index: number } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [pendingActive, setPendingActive] = useState(false);
  // Single-slot pending seek + bookkeeping for the resolver/watchdog. `lastDur` +
  // `stableAt` track when the clip's per-clip duration STOPS GROWING (it tracks
  // bufferedEnd while a clip streams, so it's not final until it stabilises).
  const pendingRef = useRef<{
    seg: number;
    sentence: number;
    frac: number;
    startedAt: number;
    lastDur: number;
    stableAt: number;
  } | null>(null);

  // While dragging the player seeker, the seeker publishes the sentence it's over
  // so the reading view highlights + scrolls it live (the drag preview). A render
  // override takes precedence over the drag preview.
  const dragOverride =
    previewSentence != null && activeSegment != null
      ? { segment: activeSegment, index: previewSentence }
      : null;
  const override = seekOverride ?? dragOverride;

  useSpokenScroll({
    bodyRef,
    activeSegment,
    currentTime: state.currentTime,
    duration: state.duration,
    isPlaying: state.isPlaying,
    weights: wrapped?.map((w) => w.weights) ?? [],
    override,
  });

  const durKnown = Number.isFinite(state.duration) && state.duration > 0;
  const onThisQueue = currentTrack?.groupId === snippet.id;

  // Latest player state mirrored for the polling resolver (which reads outside the
  // render cycle so it can't rely on effect deps re-firing — a clip that is already
  // fully buffered emits no further progress events, so a dep-driven effect would
  // never resolve and the seek would "never play").
  const stateRef = useRef({ duration: 0, buffered: 0, activeSegment, onThisQueue });
  stateRef.current = { duration: state.duration, buffered: state.buffered, activeSegment, onThisQueue };

  const clearRender = useCallback(() => {
    pendingRef.current = null;
    setPendingActive(false);
    setSeekOverride(null);
    setSeekUi({ rendering: false });
  }, [setSeekUi]);

  // Seek the player to a sentence. Referentially stable (routed through a ref) so
  // it can live on the memoized reading list without invalidating it 4×/second.
  const seekSentenceRef = useRef<(seg: number, sentence: number, text?: string) => void>(() => {});
  seekSentenceRef.current = (seg: number, sentence: number, text?: string) => {
    const segWeights = wrapped?.[seg]?.weights ?? [];
    const frac = sentenceStartFraction(segWeights, sentence);
    const onThisSeg = onThisQueue && activeSegment === seg;
    const target = frac * state.duration;
    // The paragraph's content-addressed audio hash === the Supabase Storage object
    // key `snippet-audio/<clip>.m4a`, so a seek log maps straight to the clip for
    // ground-truth ASR (no manual paragraph lookup).
    const clip = segments[seg]?.audioVersion;
    // Structured log (queryable in Sentry's logs dataset on preview/prod), not a
    // bare breadcrumb — breadcrumbs only surface attached to a captured event.
    trackEvent("seek.tap", {
      // `info` is a single STRING so log explorers that only surface string
      // attributes (e.g. the Sentry MCP) can read seg/sentence/target at a glance.
      info: `seg=${seg} s=${sentence} frac=${(Math.round(frac * 100) / 100).toFixed(2)} target=${(frac * state.duration).toFixed(1)} dur=${state.duration.toFixed(1)} buf=${state.buffered.toFixed(1)} onSeg=${onThisSeg}`,
      seg,
      sentence,
      clip,
      frac: Math.round(frac * 1000) / 1000,
      onThisSeg,
      onThisQueue,
      durKnown,
      duration: Math.round(state.duration * 100) / 100,
      buffered: Math.round(state.buffered * 100) / 100,
    });
    logSeek({ phase: "tap", seg, sentence, clip, text, target, duration: state.duration, buffered: state.buffered });
    // Paragraph start (sentence 0 / a gap tap): no timestamp needed — just play
    // this paragraph from the top. Keeps a plain paragraph tap instant.
    if (frac <= 0) {
      clearRender();
      fade(1, 0);
      if (!onThisQueue && tracks.length) playQueue(tracks, seg);
      else if (onThisQueue && activeSegment !== seg) goTo(seg);
      else {
        seek(0);
        resume();
      }
      logSeek({ phase: "immediate", seg, sentence, clip, target: 0, duration: state.duration });
      return;
    }
    // Have the audio already (same paragraph, final duration, buffered past here):
    // instant seek + play.
    if (onThisSeg && durKnown && state.buffered + 0.1 >= target) {
      clearRender();
      fade(1, 0);
      seek(target);
      resume();
      logSeek({ phase: "immediate", seg, sentence, clip, target, duration: state.duration });
      return;
    }
    // Don't have it yet: pin the highlight, show the rendering state, fade the
    // current audio out and PAUSE while we render. Pausing (rather than letting it
    // play from the paragraph's start) means you don't hear the wrong audio during
    // the wait — and buffering CONTINUES while paused (the clip's stream feeds the
    // buffer regardless of play state). The resolver seeks to the sentence + fades
    // back in once the clip's duration is final.
    pendingRef.current = { seg, sentence, frac, startedAt: nowMs(), lastDur: -1, stableAt: nowMs() };
    setPendingActive(true);
    setSeekOverride({ segment: seg, index: sentence });
    setSeekUi({ rendering: true });
    setToast("just a moment. rendering …");
    fade(0, 250);
    if (!onThisQueue && tracks.length) playQueue(tracks, seg);
    else if (onThisQueue && activeSegment !== seg) goTo(seg);
    pause();
    logSeek({ phase: "deferred", seg, sentence, clip, target, duration: state.duration, buffered: state.buffered });
  };

  // Tap handler for a paragraph block: resolve the clicked sentence (the
  // <span data-sentence=k> under the pointer), falling back to the paragraph's
  // first sentence when the gap/padding is tapped.
  const onSegClick = useCallback((seg: number, e: React.MouseEvent) => {
    const span = (e.target as HTMLElement).closest?.("[data-sentence]") as HTMLElement | null;
    const sentence = span ? Number(span.dataset.sentence) : 0;
    seekSentenceRef.current(seg, Number.isFinite(sentence) ? sentence : 0, span?.textContent ?? undefined);
  }, []);

  // Resolver: polls (not dep-driven) while a sentence seek is pending. Resolves
  // when the target clip is current AND fully buffered (so its duration — hence
  // the sentence's start time — is FINAL, not a mid-stream estimate). A watchdog
  // force-resolves after RENDER_TIMEOUT_MS so a stuck render can't strand the UI.
  useEffect(() => {
    if (!pendingActive) return;
    const RENDER_TIMEOUT_MS = 12_000;
    const tick = () => {
      const p = pendingRef.current;
      if (!p) {
        setPendingActive(false);
        return;
      }
      const s = stateRef.current;
      const onSeg = s.onThisQueue && s.activeSegment === p.seg;
      const clip = segments[p.seg]?.audioVersion;
      const now = nowMs();
      // Resolve only once the clip's duration is FINAL (stopped growing) — see
      // evalSeekResolve: a streaming clip's duration tracks bufferedEnd, so a naive
      // buffered>=duration check yields a tiny target and plays from sentence 0.
      const { stability, ready, timedOut } = evalSeekResolve(
        { duration: s.duration, buffered: s.buffered, onSeg, now },
        { lastDur: p.lastDur, stableAt: p.stableAt },
        p.startedAt,
        { durStableMs: 400, timeoutMs: RENDER_TIMEOUT_MS }
      );
      p.lastDur = stability.lastDur;
      p.stableAt = stability.stableAt;
      const elapsed = now - p.startedAt;
      if (ready) {
        const target = p.frac * s.duration;
        trackEvent("seek.resolved", {
          info: `seg=${p.seg} s=${p.sentence} target=${target.toFixed(1)} dur=${s.duration.toFixed(1)} buf=${s.buffered.toFixed(1)} elapsed=${Math.round(elapsed)}ms${timedOut ? " TIMEDOUT" : ""}`,
          seg: p.seg,
          sentence: p.sentence,
          clip,
          elapsedMs: Math.round(elapsed),
          target: Math.round(target * 100) / 100,
          duration: Math.round(s.duration * 100) / 100,
          buffered: Math.round(s.buffered * 100) / 100,
          timedOut,
        });
        clearRender();
        seek(target);
        resume();
        fade(1, 350);
        logSeek({ phase: "resolve", seg: p.seg, sentence: p.sentence, clip, target, duration: s.duration, buffered: s.buffered });
        return;
      }
      // Couldn't even land on the target clip in time — bail cleanly + report so
      // the failure is visible (this is the "never plays" class of bug).
      if (timedOut) {
        trackEvent("seek.timeout", {
          info: `seg=${p.seg} s=${p.sentence} onSeg=${onSeg} dur=${s.duration.toFixed(1)} buf=${s.buffered.toFixed(1)} (never resolved in 12s)`,
          seg: p.seg,
          sentence: p.sentence,
          clip,
          onSeg,
          buffered: Math.round(s.buffered * 100) / 100,
          duration: Math.round(s.duration * 100) / 100,
        });
        captureError(new Error("sentence_seek.timeout"), {
          context: "snippet.sentence_seek",
          snippetId: snippet.id,
          seg: p.seg,
          sentence: p.sentence,
          onSeg,
          buffered: s.buffered,
          duration: s.duration,
        });
        clearRender();
        fade(1, 0);
        resume();
        logSeek({ phase: "timeout", seg: p.seg, sentence: p.sentence, clip, target: p.frac * s.duration, duration: s.duration, buffered: s.buffered });
      }
    };
    const id = setInterval(tick, 120);
    return () => clearInterval(id);
  }, [pendingActive, clearRender, seek, resume, fade, snippet.id, segments]);

  // Auto-dismiss the brief "rendering" toast.
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2200);
    return () => clearTimeout(id);
  }, [toast]);

  // Publish the current clip's sentence-start times so the player scrubber snaps
  // to them; clear (free seek) when this snippet isn't the active clip.
  useEffect(() => {
    if (activeSegment == null || !(Number.isFinite(state.duration) && state.duration > 0)) {
      setSeekUi({ snaps: [] });
      return;
    }
    const w = wrapped?.[activeSegment]?.weights ?? [];
    setSeekUi({ snaps: sentenceStartFractions(w).map((f) => f * state.duration) });
  }, [activeSegment, state.duration, wrapped, setSeekUi]);

  // Leave no stale seek UI behind when the reading view unmounts.
  useEffect(() => () => setSeekUi({ snaps: [], rendering: false, previewSentence: null }), [setSeekUi]);

  function play() {
    if (tracks.length) playQueue(tracks, 0);
    else
      playSnippet({
        id: snippet.id,
        title,
        url: snippetAudioUrl(snippet.id, audioVersion),
      });
  }

  // ----- Refine actions ----------------------------------------------------

  async function runRefine() {
    setRefineError(null);
    setStreamText("");
    setPhase("streaming");
    const abort = new AbortController();
    abortRef.current = abort;
    // Accumulated OUTSIDE state so error paths see real progress.
    let acc = "";
    try {
      const res = await apiFetch(`/api/snippets/${snippet.id}/refine`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instructions: instructions.trim() || undefined,
          // Iterating builds on the current refined text; a fresh run always
          // starts from the canonical body (no compounding drift by default).
          base_text: iterate ? snippet.refined_markdown ?? undefined : undefined,
        }),
        signal: abort.signal,
      });
      if (!res.ok || !res.body) throw new Error("refine failed");
      promptVersionRef.current = res.headers.get("x-refine-prompt-version") ?? "unknown";

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        acc += decoder.decode(value, { stream: true });
        setStreamText(acc);
      }
      if (!acc.trim()) throw new Error("empty refinement");
      await apply(cleanupRefined(acc));
    } catch (err) {
      if (abort.signal.aborted) {
        // User cancelled: clean exit, nothing persisted.
        setStreamText("");
        setPhase("idle");
        return;
      }
      // The refine STREAM dropped mid-download (a flaky mobile connection is
      // the reported trigger). This is a Sentry blind spot by construction:
      // apiFetch only saw the 200 (the break happens while reading the body),
      // and the server's onRequestError can't see a post-200 failure. Capture
      // it explicitly — this is the "failed partway" the report was about.
      // (A PATCH failure inside apply() is handled there and never reaches here.)
      captureError(err, {
        context: "snippet.refine.stream",
        snippetId: snippet.id,
        partial: !!acc.trim(),
        chars: acc.length,
        iteration: iterate,
      });
      setRefineError(
        acc.trim()
          ? "Refinement failed partway — nothing was saved."
          : "Refinement failed. Try again."
      );
      setPhase(acc.trim() ? "error" : "idle");
    } finally {
      abortRef.current = null;
    }
  }

  // Auto-apply: persist the finished refinement, then let router.refresh()
  // swap in the server-rendered version (the streamed sections stay on screen
  // until the refreshed props arrive, so there's no flash of stale content).
  async function apply(cleaned: string) {
    setPhase("applying");
    // The refinement is already produced; the only thing between here and a
    // saved result is this PATCH. A single attempt can drop on a flaky mobile
    // connection — the silent loss the report was about — so retry a few times
    // with a short backoff before giving up. (The server ALSO persists on
    // stream completion, so this is the client-side confirmation/fallback; the
    // write is idempotent.) A 4xx won't improve on retry, so stop on those.
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 400 * attempt));
      try {
        const res = await apiFetch(`/api/snippets/${snippet.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            refined_markdown: cleaned,
            refine_prompt_version: promptVersionRef.current,
          }),
        });
        if (res.ok) {
          appliedTextRef.current = cleaned;
          trackEvent("snippet.refined", {
            promptVersion: promptVersionRef.current,
            customInstructions: !!instructions.trim(),
            iteration: iterate,
          });
          setInstructions("");
          setIterate(false);
          router.refresh();
          return;
        }
        lastErr = new Error(`HTTP ${res.status} PATCH /api/snippets/[id]`);
        if (res.status < 500) break; // client error: retrying won't help
      } catch (err) {
        lastErr = err; // network-level failure — worth another attempt
      }
    }
    // Every attempt failed. The server-side persist (onComplete) has very
    // likely already saved this exact text, so the original is untouched and a
    // reload will show the refined version — but the client save itself failed,
    // which is the reported blind spot, so capture it.
    captureError(lastErr, {
      context: "snippet.refine.apply",
      snippetId: snippet.id,
      promptVersion: promptVersionRef.current,
      iteration: iterate,
    });
    setRefineError("Couldn't save the refinement — your original is untouched.");
    setPhase("error");
  }

  async function revert() {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/snippets/${snippet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refined_markdown: null }),
      });
      if (!res.ok) throw new Error("revert failed");
      router.refresh();
    } catch {
      setRefineError("Couldn't revert. Try again.");
    } finally {
      setBusy(false);
    }
  }

  // Play one STREAMED section now (before the refinement is applied):
  // synthesize into the content-addressed cache, then enqueue the GET url.
  async function playStreamSegment(i: number) {
    const seg = streamSegments[i];
    if (!seg?.spoken.trim()) return;
    setLoadingSeg(i);
    try {
      const res = await apiFetch("/api/tts/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: seg.spoken }),
      });
      if (!res.ok) throw new Error("preview failed");
      const { v } = await res.json();
      playQueue(
        [
          {
            id: `${snippet.id}#preview-${i}`,
            title,
            url: `/api/tts/preview?v=${v}`,
            groupId: previewGroup,
            segmentIndex: i,
          },
        ],
        0
      );
    } catch {
      setRefineError("Couldn't play that section. Try again.");
    } finally {
      setLoadingSeg(null);
    }
  }

  async function archive() {
    setBusy(true);
    await fetch(`/api/snippets/${snippet.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "archived" }),
    });
    router.push("/");
    router.refresh();
  }

  async function remove() {
    const ok = await confirm({
      title: "Delete this snippet?",
      message: "This permanently removes it from your list and can't be undone.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setBusy(true);
    await fetch(`/api/snippets/${snippet.id}`, { method: "DELETE" });
    router.push("/");
    router.refresh();
  }

  const proseClass = "prose";

  // The reading paragraphs, MEMOIZED so this subtree is referentially stable
  // across the ~4Hz timeupdate re-renders (currentTime/duration/isPlaying drive
  // only the imperative useSpokenScroll highlight, never this markup). Without
  // this, every timeupdate re-commits the dangerouslySetInnerHTML and recreates
  // the sentence spans, wiping the highlight a frame before the rAF re-applies it
  // — that wipe/re-apply at ~250ms, against the 0.25s colour transition, is the
  // flicker. Deps are only what actually changes the markup (paragraph-level
  // active state included; the sentence-level highlight is applied imperatively).
  const readingList = useMemo(
    () => (
      <div data-testid="snippet-rendered" className={proseClass}>
        {segments.map((seg, i) => (
          <div
            key={i}
            data-testid={`seg-${i}`}
            data-active={activeSegment === i ? "true" : undefined}
            onClick={(e) => onSegClick(i, e)}
            title="Tap a sentence to play from there"
            style={{ cursor: "pointer", margin: "0 -8px", padding: "0 8px", borderRadius: 2 }}
            dangerouslySetInnerHTML={{ __html: wrapped?.[i]?.html ?? seg.html }}
          />
        ))}
      </div>
    ),
    [segments, wrapped, activeSegment, onSegClick, proseClass]
  );

  const isThisPlaying =
    currentTrack?.groupId === snippet.id && state.isPlaying;
  const minutes = listenMinutes(countWords(snippet.body_markdown));

  return (
    <>
      <h1 className="read-title">{title}</h1>
      <div className="read-meta">
        <Clock />
        <span>{minutes} min listen</span>
        {snippet.refined_markdown && (
          <>
            <span className="dot" />
            <span style={{ color: "var(--accent)" }}>refined for reading</span>
          </>
        )}
      </div>
      {snippet.source_url && (
        <p style={{ marginTop: -12, marginBottom: 16, fontSize: 12, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          Source: {snippet.source_url}
        </p>
      )}

      {/* Primary actions: bronze Listen + ghost Refine. */}
      <div className="read-actions">
        <button
          type="button"
          onClick={isThisPlaying ? toggle : play}
          data-testid="snippet-play"
          aria-label="Play snippet audio"
          className="btn btn-brass btn-lg"
        >
          {isThisPlaying ? <Pause /> : <Play />}
          {isThisPlaying ? "Pause" : "Listen"}
        </button>
        {!refining && phase !== "panel" && (
          <button
            type="button"
            onClick={() => {
              setIterate(false);
              setRefineError(null);
              setPhase("panel");
            }}
            data-testid="snippet-refine"
            aria-label="Refine for listening"
            className="btn btn-ghost btn-lg"
          >
            <Sparkle /> Refine
          </button>
        )}
      </div>

      {/* Secondary actions (edit / share / archive / delete). */}
      <div style={{ display: "flex", gap: 2, marginBottom: 4 }}>
        <Link
          href={`/snippets/${snippet.id}/edit`}
          data-testid="snippet-edit-button"
          aria-label="Edit snippet"
          title="Edit"
          className="icon-btn"
        >
          <Pencil />
        </Link>
        <button
          type="button"
          onClick={() => openShare({ type: "snippet", id: snippet.id, title })}
          data-testid="snippet-share"
          aria-label="Share snippet"
          title="Share"
          className="icon-btn"
        >
          <Share />
        </button>
        <button
          type="button"
          onClick={archive}
          disabled={busy}
          data-testid="snippet-archive"
          aria-label="Archive snippet"
          title="Archive"
          className="icon-btn"
        >
          <ArchiveDown />
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          data-testid="snippet-delete"
          aria-label="Delete snippet"
          title="Delete"
          className="icon-btn"
          style={{ color: "var(--danger)" }}
        >
          <Trash />
        </button>
      </div>

      {/* Refined-active banner: instant lossless revert + iterate. */}
      {snippet.refined_markdown && phase === "idle" && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
          <button
            type="button"
            onClick={() => {
              setIterate(true);
              setRefineError(null);
              setPhase("panel");
            }}
            data-testid="refine-iterate-open"
            style={{ fontSize: 13, color: "var(--accent)" }}
          >
            ↻ Refine further
          </button>
          <button
            type="button"
            onClick={revert}
            disabled={busy}
            data-testid="refine-revert"
            style={{ fontSize: 13, color: "var(--muted)" }}
          >
            Revert to original
          </button>
        </div>
      )}

      {/* Instructions panel (fresh run or iterate). */}
      {phase === "panel" && (
        <div className="refine">
          <div className="sheet-title" style={{ fontSize: 16 }}>
            {iterate ? "Refine further" : "Refine for listening"}
          </div>
          <p style={{ color: "var(--muted)", fontSize: 13, margin: "4px 0 12px" }}>
            {iterate
              ? "Run another pass on the current refined text, guided by new instructions."
              : "Tidies pasted text for the ear — header cues, code-block summaries, repaired formatting, page chrome removed — while keeping your words. Revert anytime."}
          </p>
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Extra instructions (optional)… e.g. Skip the footnotes section."
            data-testid="refine-instructions"
            className="field"
            rows={2}
          />
          <div style={{ display: "flex", gap: 10, marginTop: 12 }}>
            <button type="button" onClick={runRefine} data-testid="refine-run" className="btn btn-brass">
              <Sparkle /> {iterate ? "Refine further" : "Refine"}
            </button>
            <button type="button" onClick={() => setPhase("idle")} data-testid="refine-cancel" className="btn btn-ghost">
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Waiting card: the model reads the whole document before emitting, so
          there's a real multi-second gap before the first section. */}
      {phase === "streaming" && !streamText && (
        <div className="refine" data-testid="refine-waiting" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <p style={{ color: "var(--muted)", fontSize: 13 }}>
            Refining… the first sections appear once the model has read the whole
            passage (10–20s for long ones).
          </p>
          <button type="button" onClick={() => abortRef.current?.abort()} data-testid="refine-stop" className="btn btn-ghost" style={{ flexShrink: 0, padding: "8px 12px" }}>
            Cancel
          </button>
        </div>
      )}

      {/* Streaming progress header. */}
      {refining && streamText && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 12 }}>
          <div className="label">
            {phase === "streaming"
              ? `Refining… ${completeCount} section${completeCount === 1 ? "" : "s"} ready — tap one to listen`
              : phase === "applying"
                ? "Saving…"
                : "Refinement not saved"}
          </div>
          {phase === "streaming" && (
            <button type="button" onClick={() => abortRef.current?.abort()} data-testid="refine-stop" className="btn btn-ghost" style={{ flexShrink: 0, padding: "6px 12px" }}>
              Cancel
            </button>
          )}
          {phase === "error" && (
            <button
              type="button"
              onClick={() => {
                setStreamText("");
                setRefineError(null);
                setPhase("idle");
              }}
              data-testid="refine-dismiss"
              className="btn btn-ghost"
              style={{ flexShrink: 0, padding: "6px 12px" }}
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {refineError && <p style={{ marginTop: 8, fontSize: 14, color: "var(--danger)" }}>{refineError}</p>}

      <div className="rule-flourish">◦</div>

      {/* Body: streamed refined sections while refining (same reading layout,
          tappable as they complete); otherwise the standard server-rendered
          paragraphs with the full queue/highlight interaction. */}
      <div ref={bodyRef}>
        {refining && streamText ? (
          <div data-testid="refine-stream" className={proseClass}>
            {streamSegments.map((seg, i) => {
              const complete = i < completeCount;
              return (
                <div
                  key={i}
                  data-testid={`refine-seg-${i}`}
                  onClick={complete ? () => playStreamSegment(i) : undefined}
                  title={complete ? "Tap to play this section" : undefined}
                  data-active={activeStreamSeg === i ? "true" : undefined}
                  style={{
                    margin: "0 -8px",
                    padding: "0 8px",
                    borderRadius: 2,
                    cursor: complete ? "pointer" : "default",
                    opacity: complete ? 1 : 0.6,
                    background: activeStreamSeg === i ? "var(--lamp)" : loadingSeg === i ? "var(--surface-2)" : undefined,
                    transition: "background-color 0.3s ease",
                  }}
                  dangerouslySetInnerHTML={{ __html: renderMarkdownClient(seg.raw) }}
                />
              );
            })}
          </div>
        ) : segments.length ? (
          readingList
        ) : (
          <div
            data-testid="snippet-rendered"
            className={proseClass}
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        )}
      </div>

      {toast && (
        <div className="toast" data-testid="seek-toast" role="status">
          {toast}
        </div>
      )}
    </>
  );
}
