"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Snippet } from "@/lib/snippets-db";
import { usePlayer } from "@/context/PlayerProvider";
import { useShare } from "@/context/ShareProvider";
import { useConfirm } from "@/context/ConfirmProvider";
import { snippetAudioUrl, segmentTracks } from "@/lib/snippet-audio";
import { planReading } from "@/lib/plan-reading";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { cleanupRefined } from "@/lib/refine-prompt";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent, captureError, breadcrumb } from "@/lib/telemetry";
import { logSeek, seekInfo } from "@/lib/seek-debug";
import { useSpokenScroll } from "@/hooks/useSpokenScroll";
import { useAlignment } from "@/hooks/useAlignment";
import { wrapSentencesHtml } from "@/lib/wrap-sentences";
import { alignedWeights } from "@/lib/alignment-weights";
import { deriveSegMarkers, allStartsDerived, TRUST, type SegMarkers } from "@/lib/marker-trust";
import { refiningSentenceKeys } from "@/lib/refining";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { paragraphSettled } from "@/lib/reading-settle";
import { seekTargetSeconds, sentenceSnapSeconds } from "@/lib/sentence-seek";
import { sentenceStartFraction, activeSentence } from "@/lib/sentence-split";
import { effectiveDuration } from "@/lib/smooth-follow";
import { countWords, listenMinutes } from "@/lib/snippet-stats";
import { Play, Pause, Sparkle, Share, ArchiveDown, Trash, Pencil, Clock } from "./atrium-icons";

interface Segment {
  html: string; // server-rendered + sanitized HTML for this paragraph
  audioVersion: string; // content hash of this paragraph's spoken text
  // The sentence partition, computed ONCE server-side (planReading): word counts
  // place the <span data-sentence=k> spans, weights drive the estimate. The aligner
  // folds by the same partition, so spans ↔ aligned timestamps line up 1:1.
  wordCounts: number[];
  weights: number[];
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

// Resolve the text node directly under a pointer (browser quirk: the spec method
// is caretPositionFromPoint, Chromium/WebKit historically expose caretRangeFromPoint).
// Returns null where neither exists (jsdom) — callers fall back to geometry.
function caretNodeFromPoint(x: number, y: number): Node | null {
  const d = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node } | null;
  };
  if (typeof d.caretRangeFromPoint === "function") return d.caretRangeFromPoint(x, y)?.startContainer ?? null;
  if (typeof d.caretPositionFromPoint === "function") return d.caretPositionFromPoint(x, y)?.offsetNode ?? null;
  return null;
}

// The sentence span geometrically nearest a point within `segEl`. Used when a tap
// lands OUTSIDE every span (a trailing line-end, an inter-sentence gap, the seg
// div's 8px padding, or the bare <p>) — there `e.target` is the block element, not a
// glyph, so closest() finds nothing. We pick the span whose rect is nearest the
// pointer rather than wrongly defaulting to sentence 0 (which seeks to the paragraph
// TOP — the "tapped a sentence, played from the first" bug). Line proximity dominates
// horizontal distance (×1000) so tapping past the end of a line picks THAT line's
// sentence, not a horizontally-closer one above/below. A span can wrap lines, so we
// scan all of its client rects.
function nearestSentenceSpan(segEl: Element | null, x: number, y: number): Element | null {
  if (!segEl) return null;
  let best: Element | null = null;
  let bestDist = Infinity;
  for (const span of segEl.querySelectorAll<HTMLElement>("[data-sentence]")) {
    for (const r of span.getClientRects()) {
      const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
      const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
      const dist = dy * 1000 + dx;
      if (dist < bestDist) {
        bestDist = dist;
        best = span;
      }
    }
  }
  return best;
}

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
  const { state, playQueue, playSnippet, goTo, toggle, seek, play: resumePlayback, pause, fade, fadeInAfterSeek, setBufferGoal, rebuildCurrent, registerScrubCommit, seekUi, setSeekUi } =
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
    () => (streamText ? planReading(streamText) : []),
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
  const [wrapped, setWrapped] = useState<{ html: string }[] | null>(null);
  useEffect(() => {
    // Client-only by necessity: DOMParser is browser-only AND the wrapped markup
    // must differ from the SSR HTML, so computing it during render would cause a
    // hydration mismatch — deferring to a post-mount setState is the correct shape.
    // The sentence partition (word counts) is the server's, applied here — the
    // client never re-segments (see plan-reading.ts / wrap-sentences.ts).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWrapped(segments.length ? segments.map((s) => wrapSentencesHtml(s.html, s.wordCounts)) : null);
    // contentKey already captures the only relevant change in `segments`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  // Forced-alignment upgrade (feature-flagged; estimate is the default floor).
  // Fetch real per-sentence timestamps for the paragraphs being read, then express
  // them as per-sentence DURATION weights so the SAME estimate consumers below
  // (highlight, scrubber snaps, tap-to-seek) use the real ~16 ms times with no
  // other change. A miss / low-confidence span falls back to the estimate.
  const alignmentEnabled = isAlignmentEnabled();
  // A deferred (not-ready) sentence seek in flight: the tapped {seg, sentence}.
  // Drives the override highlight (below), the resolver effect (further down), AND
  // alignment warming (a tapped cold segment must start aligning at TAP time, not
  // when it becomes active, so its timestamps can land during the buffering wait).
  const [pendingSeek, setPendingSeek] = useState<{ seg: number; sentence: number } | null>(null);
  // Segments to keep aligned: the active paragraph, a small warm-ahead window (the
  // next clips the queue will play — mirrors the audio warm-ahead so their real
  // timestamps are ready before we reach them), and the pending-seek target (a cold
  // cross-paragraph tap). Deduped + clamped; `useAlignment` no-ops on ones it has.
  const ALIGN_WARM_AHEAD = 2;
  const alignWarm = useMemo(() => {
    const set = new Set<number>();
    if (activeSegment != null) {
      for (let d = 0; d <= ALIGN_WARM_AHEAD; d++) set.add(activeSegment + d);
    }
    if (pendingSeek) set.add(pendingSeek.seg);
    return [...set].filter((s) => s >= 0 && s < segments.length);
  }, [activeSegment, pendingSeek, segments.length]);
  // The paragraphs the reader is ENGAGED with — active + a tapped pending-seek target.
  // These get a live marker STREAM (fast progressive delivery); the wider `alignWarm`
  // prefetch set rides the poll only (no held connection per prefetch). This is also the
  // breathing scope (see refiningSegments below) — same set, computed once.
  const engagedSegments = useMemo(() => {
    const set = new Set<number>();
    if (activeSegment != null) set.add(activeSegment);
    if (pendingSeek) set.add(pendingSeek.seg);
    return [...set].filter((s) => s >= 0 && s < segments.length);
  }, [activeSegment, pendingSeek, segments.length]);
  const { alignments, ready: alignReady, exhausted: alignExhausted } = useAlignment({
    snippetId: snippet.id,
    segments: alignWarm,
    streamSegments: engagedSegments,
    enabled: alignmentEnabled,
  });
  const weightsBySegment = useMemo(
    () =>
      segments.map((s, i) => {
        const a = alignments[i];
        if (a) {
          const w = alignedWeights(s.weights, a);
          if (w) return w;
        }
        return s.weights;
      }),
    [segments, alignments]
  );

  // Which segments visibly BREATHE while refining: only what the user is actively
  // engaged with — the paragraph being read (active) + a paragraph they've tapped to
  // jump to (pending-seek). NOT the warm-ahead PREFETCH window (alignWarm includes the
  // next clips so their timestamps land before we reach them — but breathing those
  // background paragraphs lit up far/unrelated text the reader wasn't looking at). So
  // breathing is scoped tighter than fetching: we still warm-ahead the alignment, we
  // just don't paint the prefetch as "refining".
  // Same set as the marker-stream scope above (active + pending-seek): the reader only
  // sees "refining" breathing on paragraphs they're engaged with, never the warm-ahead
  // prefetch.
  const refiningSegments = engagedSegments;

  // Per-sentence REFINING set: a sentence in a breathing segment breathes until it's
  // rendered AND its start is certain. A function of refinement state — position-
  // independent in that a TAPPED far paragraph (pending-seek) breathes regardless of
  // the playhead. The "fetching" case is included (no alignment yet ⇒ not certain).
  const refiningKeys = useMemo(() => {
    // Per-engaged-segment trust markers, computed synchronously from the current
    // alignment (canonical vs partial via `alignReady`) so the breathe state is never a
    // render stale. A sentence stops breathing once its start is RESOLVED (≥ derived) —
    // the progressive-trust rule (was "until startCertain").
    const markersBySeg = new Map<number, SegMarkers>();
    for (const seg of refiningSegments) {
      const a = alignments[seg];
      markersBySeg.set(
        seg,
        deriveSegMarkers({
          baseWeights: segments[seg]?.weights ?? [],
          canonical: alignReady.has(seg) ? a ?? null : null,
          partial: alignReady.has(seg) ? null : a ?? null,
        })
      );
    }
    return refiningSentenceKeys({
      // Estimate-only mode (alignment off): nothing is "refining" — there's no
      // real-timestamp upgrade to wait for, so sentences never breathe.
      requested: alignmentEnabled ? refiningSegments : [],
      rendered: wrapped != null,
      counts: segments.map((s) => s.wordCounts.length),
      isResolved: (seg, i) => (markersBySeg.get(seg)?.startTrust[i] ?? 0) >= TRUST.derived,
    });
  }, [alignmentEnabled, refiningSegments, wrapped, segments, alignments, alignReady]);

  // Full visibility into whether the estimate actually upgraded to real timestamps:
  // when a paragraph's alignment first arrives, log how it was applied — `aligned`
  // (real times, whole paragraph), `partial` (real up to the low-confidence tail,
  // estimate after), or `estimate` (alignment present but unusable → char estimate).
  // Once per segment; no transcript text (indices/timings/quality only).
  const appliedReported = useRef<Set<number>>(new Set());
  useEffect(() => {
    if (activeSegment == null) return;
    const a = alignments[activeSegment];
    if (!a || appliedReported.current.has(activeSegment)) return;
    appliedReported.current.add(activeSegment);
    const real = alignedWeights(segments[activeSegment]?.weights ?? [], a) != null;
    trackEvent("align.applied", {
      seg: activeSegment,
      mode: !real ? "estimate" : a.quality.low_conf_from_index != null ? "partial" : "aligned",
      quality_ok: a.quality.ok,
      low_conf_from_index: a.quality.low_conf_from_index,
      audio_sec: a.audio_sec,
      n_sentences: a.sentences.length,
    });
  }, [activeSegment, alignments, segments]);

  // RESPECT-THE-CLICK: right after a seek LANDS, keep the highlight pinned to the
  // sentence the user tapped until the time-estimate actually catches up to it.
  // Without this, the moment the seek resolves the estimate takes over — and if the
  // landed timestamp reads a touch BEHIND the tapped sentence (heuristic drift), it
  // lights the PREVIOUS sentence for a beat then walks forward, which looks like the
  // tap was ignored. The hold releases as soon as the estimate reaches the tapped
  // sentence (seamless hand-off) or after a short timeout (a capped/way-off landing).
  const [postSeekHold, setPostSeekHold] = useState<{ seg: number; sentence: number } | null>(null);
  // The hold is RELEASED (derived, no setState) the instant the time-estimate
  // reaches the tapped sentence — then the estimate continues forward seamlessly
  // with no backward jump. (The state itself is dropped by the timeout effect
  // below; this just stops applying it the moment playback catches up.)
  const holdActive =
    postSeekHold != null &&
    !(() => {
      if (activeSegment !== postSeekHold.seg) return false;
      const sw = weightsBySegment[activeSegment] ?? [];
      // Same stable-denominator rule as the highlight: a non-final (cold, growing)
      // duration would make the estimate overshoot, so use the char estimate then.
      const dur = effectiveDuration(state.durationFinal ? state.duration : NaN, sw);
      const progress = dur > 0 ? Math.min(1, Math.max(0, state.currentTime / dur)) : 0;
      const caught = activeSentence(sw, progress).index;
      // Release when playback reaches the tapped sentence. While the length isn't
      // final yet, require an EXACT match — an early overshoot (estimate briefly
      // past the tap) must NOT release the hold, or it defeats "respect the click".
      return state.durationFinal ? caught >= postSeekHold.sentence : caught === postSeekHold.sentence;
    })();
  // PIN the highlight, in priority order: (1) the tapped sentence while a seek is
  // rendering, (2) the sentence UNDER THE SCRUBBER while the MiniPlayer drag previews
  // it (active gesture beats a passive hold), (3) the just-tapped sentence we're
  // holding post-land. Otherwise the rAF estimate drives it. The hook glides it in.
  const seekOverride = pendingSeek
    ? { segment: pendingSeek.seg, index: pendingSeek.sentence }
    : seekUi.previewSentence != null && activeSegment != null
      ? { segment: activeSegment, index: seekUi.previewSentence }
      : holdActive && postSeekHold
        ? { segment: postSeekHold.seg, index: postSeekHold.sentence }
        : null;

  // Safety net: never hold the highlight hostage. The hold normally stops applying
  // the moment the estimate catches up (holdActive above); this drops the stale
  // state after a timeout in case it never does (a capped far seek, or a badly-off
  // duration estimate) so playback's real position can light up.
  useEffect(() => {
    if (!postSeekHold) return;
    const id = setTimeout(() => setPostSeekHold(null), 4000);
    return () => clearTimeout(id);
  }, [postSeekHold]);

  // Tell the player a seek is being prepared (so the MiniPlayer shows its loading
  // state — gradient bars, hidden knob, spinner — even when the target is a cache
  // hit whose length is already final).
  useEffect(() => {
    setSeekUi({ rendering: pendingSeek != null });
  }, [pendingSeek, setSeekUi]);

  // Has the ACTIVE paragraph SETTLED? — its real forced-alignment landed (or the poll
  // gave up, or alignment is off). Until then we must NOT paint the char-estimate
  // scrubber markers / clip time only to shift them when alignment arrives (#128). The
  // sentence highlight is deliberately NOT gated by this (owner's signed-off scope:
  // scrubber markers + time only); it keeps riding the estimate via useSpokenScroll.
  const activeSettled = useMemo(
    () => paragraphSettled(activeSegment, { enabled: alignmentEnabled, ready: alignReady, exhausted: alignExhausted }),
    [activeSegment, alignmentEnabled, alignReady, alignExhausted]
  );

  // The progressive-trust scrubber gate (owner decision): show markers + enable the
  // seeker once EVERY sentence start is at least "derived" — then their positions
  // re-derive toward the certain timestamps as alignment lands (supersedes #128's
  // withhold-until-settled for marker VISIBILITY; the clip-time readout still rides
  // `settled`). Estimate mode (or no active clip) → always seekable, exactly as before.
  // Exhausted (poll gave up, alignment never landed) also reveals — never hang withheld.
  const activeSeekable = useMemo(() => {
    if (!alignmentEnabled || activeSegment == null) return true;
    if (alignExhausted.has(activeSegment)) return true;
    const a = alignments[activeSegment];
    const markers = deriveSegMarkers({
      baseWeights: segments[activeSegment]?.weights ?? [],
      canonical: alignReady.has(activeSegment) ? a ?? null : null,
      partial: alignReady.has(activeSegment) ? null : a ?? null,
    });
    return allStartsDerived(markers);
  }, [alignmentEnabled, activeSegment, alignExhausted, alignReady, alignments, segments]);

  // Publish the CURRENT clip's sentence-start times so the MiniPlayer can snap the
  // drag to sentence boundaries (chapter stops). Recompute when the playing
  // paragraph, its trustworthy duration, or its sentence weights change.
  const activeSnaps = useMemo(
    () =>
      activeSegment != null
        ? sentenceSnapSeconds(weightsBySegment[activeSegment] ?? [], state.duration)
        : [],
    [activeSegment, weightsBySegment, state.duration]
  );
  // Withhold the markers (publish no snaps) until the paragraph settles; once settled,
  // publish the real snaps and flag the player so it reveals markers + the real time.
  useEffect(() => {
    setSeekUi({
      // Markers show once SEEKABLE (all starts ≥ derived); they then re-derive as trust
      // climbs. The time readout still gates on `settled` (#128).
      snaps: activeSeekable ? activeSnaps : [],
      seekable: activeSeekable,
      settled: activeSettled,
      biasedSnap: alignmentEnabled,
    });
  }, [activeSnaps, activeSeekable, activeSettled, alignmentEnabled, setSeekUi]);

  // #128 telemetry — the withhold→reveal is otherwise invisible (pure UI state). Log
  // `scrub.settle` ONCE per active paragraph when it settles: `withheld_ms` = how long
  // the user saw the withheld scrubber (markers hidden + "--:--" + seeker disabled),
  // `source` = ready (canonical alignment landed) vs exhausted (poll gave up / unusable
  // → revealed the estimate). Alignment-only: estimate mode is always settled (no
  // withhold), so there's nothing to report. Mirrors align.applied's once-per-seg shape.
  const settleSince = useRef<Map<number, number>>(new Map());
  const settleReported = useRef<Set<number>>(new Set());
  useEffect(() => {
    const seg = activeSegment;
    if (seg == null || !alignmentEnabled) return;
    if (settleReported.current.has(seg)) return;
    // Stamp when this paragraph became active (≈ when the user first faces its
    // scrubber); an instant cache-hit settle stamps + settles the same tick → ~0ms.
    if (!settleSince.current.has(seg)) settleSince.current.set(seg, performance.now());
    if (!activeSettled) return; // still withheld — wait for the reveal
    const since = settleSince.current.get(seg) ?? performance.now();
    settleReported.current.add(seg);
    trackEvent("scrub.settle", {
      seg,
      withheld_ms: Math.round(performance.now() - since),
      source: alignReady.has(seg) ? "ready" : "exhausted",
    });
  }, [activeSegment, activeSettled, alignmentEnabled, alignReady]);

  // Log the highlight track (queryable + local), so a "previous sentence lit up
  // for a beat after I tapped" is visible after the fact — `src=override` is what
  // the user pinned (tap/drag/hold), `src=estimate` is the time-driven guess.
  const onHighlight = useCallback(
    (h: { segment: number; index: number; source: "override" | "estimate" }) => {
      const clip = segments[h.segment]?.audioVersion;
      // TEMP (PII): include the highlighted sentence's text so the logs show what
      // actually lit up vs. what was tapped (the tap-mapping gap diagnosis).
      let text: string | undefined;
      try {
        text =
          document.querySelector(`[data-testid="seg-${h.segment}"] [data-sentence="${h.index}"]`)?.textContent?.trim() ||
          undefined;
      } catch {
        /* DOM query guard */
      }
      logSeek({ kind: "highlight", seg: h.segment, sentence: h.index, source: h.source, clip, text, duration: state.duration });
      trackEvent("seek.highlight", {
        info: `${seekInfo({ seg: h.segment, sentence: h.index, duration: state.duration, clip, text })} src=${h.source}`,
        seg: h.segment, sentence: h.index, source: h.source, clip: clip ?? null, text: text ?? null,
      });
    },
    [segments, state.duration]
  );

  useSpokenScroll({
    bodyRef,
    activeSegment,
    currentTime: state.currentTime,
    duration: state.duration,
    durationFinal: state.durationFinal,
    isPlaying: state.isPlaying,
    weights: weightsBySegment,
    override: seekOverride,
    seeking: seekUi.seeking,
    refining: refiningKeys,
    onHighlight,
  });

  function play() {
    if (tracks.length) playQueue(tracks, 0);
    else
      playSnippet({
        id: snippet.id,
        title,
        url: snippetAudioUrl(snippet.id, audioVersion),
      });
  }

  // Tap a SENTENCE: jump playback to the start of the tapped sentence. A tap that
  // lands on a sentence span seeks to that sentence's start time (its length-
  // weighted start fraction × the clip's TRUE duration — see sentence-seek.ts /
  // the X-Audio-Duration header that makes the duration trustworthy). A tap on the
  // gap (or sentence 0) resolves to the paragraph start, preserving the old
  // tap-a-paragraph-to-play behavior.
  //
  // Two cases:
  //  • Same paragraph, already playing, duration known → seek IMMEDIATELY.
  //  • Otherwise (a different paragraph, or this snippet isn't playing yet, or its
  //    duration isn't trustworthy yet — a cold stream) → it's NOT READY. Be honest:
  //    pin the highlight to the tapped sentence AT ONCE (the `override`), fade the
  //    sound DOWN and PAUSE (don't blast the paragraph from its top while we wait),
  //    switch to that track, and a resolver lands the seek EXACTLY at the sentence
  //    the moment its duration is FINAL (stopped growing + fully buffered — see
  //    evalSeekResolve). Single slot: a newer tap replaces it (newest tap wins).
  //
  // The body list is memoized so it survives the ~4Hz timeupdate re-renders (else
  // React re-commits the paragraph HTML and wipes the imperatively-applied sentence
  // highlight every frame — the flicker). So its onClick must be REFERENTIALLY
  // STABLE: route through a ref that always holds the latest closure.

  function sentenceOf(e: {
    target: EventTarget | null;
    clientX?: number;
    clientY?: number;
  }): { index: number; text?: string; hit: boolean } {
    // 1. Direct hit: the tap landed on a glyph inside a sentence span.
    let el = e.target instanceof Element ? e.target.closest("[data-sentence]") : null;

    // 2. Miss: the tap landed off any span — a trailing line-end, an inter-sentence
    //    whitespace gap, the seg div's 8px padding, or the bare <p>. There e.target is
    //    the BLOCK element (textContent = the whole paragraph), so closest() finds
    //    nothing and we'd wrongly fall to sentence 0 → seek to the paragraph TOP (the
    //    "tapped paragraph 21, started from the top" bug). Resolve what's actually
    //    under the pointer instead: first the caret's text node, then — if that's a
    //    bare gap node with no span ancestor — the geometrically nearest span.
    if (!el && typeof e.clientX === "number" && typeof e.clientY === "number") {
      const caret = caretNodeFromPoint(e.clientX, e.clientY);
      const caretEl = caret instanceof Element ? caret : caret?.parentElement ?? null;
      el = caretEl?.closest("[data-sentence]") ?? null;
      if (!el) {
        const segEl = e.target instanceof Element ? e.target.closest('[data-testid^="seg-"]') : null;
        el = nearestSentenceSpan(segEl, e.clientX, e.clientY);
      }
    }

    if (!el) {
      // Genuinely no span resolvable (e.g. a single-chunk paragraph with no markers,
      // where sentence 0 IS the whole paragraph). Keep index 0 + hit=false so the
      // telemetry still distinguishes this from a real hit.
      const raw = e.target instanceof Element ? e.target.textContent?.trim() || undefined : undefined;
      return { index: 0, text: raw, hit: false };
    }
    const k = Number((el as HTMLElement).dataset.sentence);
    const index = Number.isFinite(k) && k >= 0 ? k : 0;
    return { index, text: el.textContent?.trim() || undefined, hit: true };
  }

  // Core "play from this sentence" — shared by a TEXT TAP and a SCRUBBER RELEASE
  // (`via`). `resume` is set by the scrubber, which fades+pauses while you drag, so
  // the immediate path must fade back in and resume (a tap is already playing).
  function seekToSentence(
    seg: number,
    sentence: number,
    opts: { via: "tap" | "scrub"; resume?: boolean; text?: string; hit?: boolean }
  ): void {
    const { via, resume, text, hit = true } = opts;
    const clip = segments[seg]?.audioVersion;
    // The sentence's START fraction within its paragraph (0..1), known right now
    // from the weights even before the target clip's duration loads. × duration =
    // the start time in seconds.
    const w = weightsBySegment[seg] ?? [];
    const frac = sentenceStartFraction(w, sentence);
    const playingThis = currentTrack?.groupId === snippet.id;
    const sameClip = playingThis && activeSegment === seg;
    const viaSuffix = via === "scrub" ? " via=scrub" : "";
    // AUDIO-CERTAINTY GATE: only start audio AT a sentence once we know its start with
    // certainty. Sentence 0 is the paragraph start (time 0, always certain); otherwise
    // the start must come from a real aligned timestamp, never the estimate. Without it
    // we take the deferred path (pin + breathe + wait for alignment), never an
    // estimated immediate jump.
    // The gate is alignment-only: in estimate mode there's no certainty mechanism, so
    // seeks land on the estimate exactly as before (!alignmentEnabled ⇒ treat as certain).
    // PROGRESSIVE-TRUST gate (was the canonical-only `sentenceStartCertain`): the start is
    // "known" at >= `derived` — a REAL aligned time, either a streaming partial's own value OR
    // derived from the PREVIOUS sentence's known end (marker-trust.ts). So a cold seek — incl.
    // the LAST sentence, whose start ≈ the prior sentence's end — lands as soon as that boundary
    // finalizes mid-synth, instead of waiting for the late canonical /align object. Consistent
    // with the breathing/scrubber (which already gate on >= derived). Sentence 0 = paragraph
    // start (always known); estimate mode has no certainty mechanism (land on the estimate).
    const startKnown =
      sentence === 0 ||
      !alignmentEnabled ||
      (deriveSegMarkers({
        baseWeights: segments[seg]?.weights ?? [],
        canonical: alignReady.has(seg) ? alignments[seg] ?? null : null,
        partial: alignReady.has(seg) ? null : alignments[seg] ?? null,
      }).startTrust[sentence] ?? TRUST.estimate) >= TRUST.derived;
    if (sameClip && state.durationFinal && startKnown) {
      // Same clip, TRUSTWORTHY length: seek now — but ONLY if the target is already
      // buffered. Seeking into not-yet-buffered MSE audio clamps to the seekable
      // start (~0) and plays from the beginning, so an unbuffered target must take
      // the deferred path (which waits for buffering) instead.
      const target = seekTargetSeconds(w, sentence, state.duration);
      if (target != null && state.buffered + 0.2 >= target) {
        if (resume) fade(0, 0); // mute THROUGH the seek (the drag faded out)
        seek(target);
        setPostSeekHold({ seg, sentence }); // respect the click until the estimate catches up
        // TEMP: tapped text + hit flag now go to Sentry too (PII, intentionally — to
        // catch the tap-mapping gap where hit=0 falls back to s=0); re-gate later.
        trackEvent("seek.tap", {
          info: seekInfo({ seg, sentence, frac, target, duration: state.duration, cached: state.cached, clip, text, hit }) + viaSuffix,
          seg, sentence, frac, target, deferred: false, cached: state.cached, clip: clip ?? null, hit, text: text ?? null,
        });
        logSeek({ kind: "immediate", seg, sentence, frac, clip, text, target, duration: state.duration });
        // Scrubber release: we were faded+paused for the drag — resume and fade back
        // in only once the playhead LANDS (no pre-seek blip), like the resolver does.
        if (resume) {
          resumePlayback();
          fadeInAfterSeek(1, 200, (actual) =>
            logSeek({ kind: "resolved", seg, sentence, frac, clip, text, target, actual, duration: state.duration })
          );
        }
        return;
      }
    }
    // NOT READY (other paragraph, or a current clip whose length isn't final yet /
    // whose target isn't buffered — e.g. a forward scrub into unbuffered audio): pin
    // + fade-down + pause; the resolver lands it once the target is buffered (and
    // resumes playback there). Setting pendingSeek drives the `override` highlight
    // and (re)starts the resolver — a newer tap/release just overwrites it. Switch
    // tracks FIRST, then pause LAST: goTo/playQueue run startTrack/SET_QUEUE which
    // force isPlaying:true, so pausing BEFORE the switch gets clobbered and the
    // rebuilt clip plays from its start through the render ("played from start").
    setPendingSeek({ seg, sentence });
    if (!sameClip) {
      if (playingThis) goTo(seg);
      else if (tracks.length) playQueue(tracks, seg);
    }
    fade(0, 500); // ease the sound down (buffering continues while paused)
    pause();
    trackEvent("seek.tap", {
      info: seekInfo({ seg, sentence, frac, clip, text, hit }) + viaSuffix,
      seg, sentence, frac, deferred: true, clip: clip ?? null, hit, text: text ?? null,
    });
    logSeek({ kind: "deferred", seg, sentence, frac, clip, text });
  }

  // Stable onClick for the memoized body: route through a ref holding the latest
  // closure (the body is memoized to survive ~4Hz timeupdate re-renders).
  const tapRef = useRef<(seg: number, e: MouseEvent) => void>(() => {});
  tapRef.current = (seg, e) => {
    const { index: sentence, text, hit } = sentenceOf(e);
    seekToSentence(seg, sentence, { via: "tap", text, hit });
  };
  const onTap = useCallback((seg: number, e: MouseEvent) => tapRef.current(seg, e), []);

  // SCRUBBER RELEASE → play the sentence under the seeker exactly as a tap would
  // (reusing seekToSentence: same-clip seek + postSeekHold, or the deferred
  // resolver). The scrubber only moves within the CURRENT clip, so `seg` is the
  // active segment. Registered through a stable wrapper reading the latest closure.
  const scrubCommitRef = useRef<(sentence: number) => void>(() => {});
  scrubCommitRef.current = (sentence) => {
    if (activeSegment == null) return;
    const text =
      document.querySelector(`[data-testid="seg-${activeSegment}"] [data-sentence="${sentence}"]`)?.textContent?.trim() ||
      undefined;
    seekToSentence(activeSegment, sentence, { via: "scrub", resume: true, text });
  };
  useEffect(() => {
    registerScrubCommit((s) => scrubCommitRef.current(s));
    return () => registerScrubCommit(null);
  }, [registerScrubCommit]);

  // Resolver for a deferred (not-ready) seek. Polls — NOT a dep-driven effect — so
  // it still fires for an already-fully-buffered clip that emits no more `progress`
  // events. It reads the latest player state via a ref, and lands the seek only
  // once the target track is current AND its per-clip duration is FINAL (stopped
  // growing + fully buffered, via evalSeekResolve): a streaming clip's duration
  // grows toward the real length, so resolving early would seek to frac × a tiny
  // duration ≈ the paragraph start (the "tapped sentence 2, played from 0" bug). A
  // 12s watchdog force-resolves so a wedged stream can't hang the UI forever.
  const seekStateRef = useRef({ duration: state.duration, durationFinal: state.durationFinal, cached: state.cached, buffered: state.buffered, activeSegment });
  seekStateRef.current = { duration: state.duration, durationFinal: state.durationFinal, cached: state.cached, buffered: state.buffered, activeSegment };
  // Weights + alignment upgrade as alignment lands; the resolver reads them LIVE so a
  // deferred jump lands on the REAL aligned start (not the captured estimate) the
  // moment certainty arrives.
  const weightsRef = useRef(weightsBySegment);
  weightsRef.current = weightsBySegment;
  const alignmentsRef = useRef(alignments);
  alignmentsRef.current = alignments;
  const alignReadyRef = useRef(alignReady);
  alignReadyRef.current = alignReady;
  useEffect(() => {
    if (!pendingSeek) return;
    const startedAt = performance.now();
    // Hard ceiling for the whole deferred wait. Sized to OUTLAST the ~60s alignment
    // poll ladder so an eventual alignment is honored (land on real times) before we
    // fall back to the estimate — the agreed safety valve for "alignment never comes".
    const CEILING_MS = 65_000;
    const clip = segments[pendingSeek.seg]?.audioVersion;
    let trackActiveSince: number | null = null;
    // Read weights LIVE so a deferred jump lands on the REAL aligned start once
    // alignment arrives mid-wait (not the estimate captured at tap time).
    const liveW = () => weightsRef.current[pendingSeek.seg] ?? [];
    // AUDIO-CERTAINTY GATE: don't land (start audio) until the tapped sentence's start
    // is known with certainty — sentence 0 is the clip start, else a real aligned time.
    // Same progressive-trust gate as the immediate path, read LIVE via refs so a deferred
    // jump lands the moment the streaming partial finalizes the target's start (>= derived),
    // not when the late canonical arrives.
    const certain = () => {
      if (pendingSeek.sentence === 0 || !alignmentEnabled) return true;
      const s = pendingSeek.seg;
      const a = alignmentsRef.current[s] ?? null;
      const isCanonical = alignReadyRef.current.has(s);
      const m = deriveSegMarkers({
        baseWeights: segments[s]?.weights ?? [],
        canonical: isCanonical ? a : null,
        partial: isCanonical ? null : a,
      });
      return (m.startTrust[pendingSeek.sentence] ?? TRUST.estimate) >= TRUST.derived;
    };
    // Char-estimate of the FULL clip length (chars / ~15-per-sec, the same model
    // the highlight uses), for when no trustworthy length is available yet.
    const estDur = () => effectiveDuration(NaN, liveW());

    const land = (event: "resolved" | "timeout", dur: number, estimated: boolean) => {
      const buffered = seekStateRef.current.buffered;
      const cached = seekStateRef.current.cached;
      const target = seekTargetSeconds(liveW(), pendingSeek.sentence, dur) ?? 0;
      const elapsedMs = performance.now() - startedAt;
      // Never seek PAST the buffered region — seeking into unbuffered MSE audio
      // clamps to ~0 and plays from the start (observed at the watchdog on a cold
      // far seek: target 99s, only 35s buffered → played from the beginning). Land
      // at the furthest buffered point instead; `capped` flags that we couldn't
      // reach the intended sentence (the clip hadn't streamed that far yet).
      const reachable = Math.max(0, buffered - 0.3);
      const capped = target > reachable && buffered > 0;
      const seekTo = capped ? reachable : target;
      // Mute THROUGH the seek, then fade in only once the playhead has LANDED. A
      // cross-paragraph rebuild resets el.volume to 1, so resuming before the seek
      // applies leaks a brief blip of the pre-seek position (the clip start) — this
      // silences it. `onLanded` reports where we actually settled.
      fade(0, 0);
      seek(seekTo);
      resumePlayback();
      setBufferGoal(0); // landed — playhead is at the target, normal back-pressure resumes
      setPendingSeek(null);
      // Respect the click: pin the highlight to the tapped sentence until the
      // estimate catches up — UNLESS we capped short of it (couldn't buffer that far),
      // where playback genuinely starts earlier and pinning ahead would mislead.
      if (!capped) setPostSeekHold({ seg: pendingSeek.seg, sentence: pendingSeek.sentence });
      // Log the resolve IMMEDIATELY (robust — never lost to a later tap/unmount).
      const common = { seg: pendingSeek.seg, sentence: pendingSeek.sentence, target, duration: dur, buffered, cached };
      const info = seekInfo({ ...common, elapsedMs, clip }) + (estimated ? " est=1" : "") + (capped ? " capped=1" : "");
      trackEvent(event === "timeout" ? "seek.timeout" : "seek.resolved", {
        info, ...common, elapsedMs, estimated, capped, clip: clip ?? null,
      });
      if (event === "timeout") {
        captureError(new Error("sentence_seek.timeout"), {
          context: "sentence-seek", seg: pendingSeek.seg, sentence: pendingSeek.sentence, duration: dur, target,
        });
      }
      // Fade in at the target + record where playback ACTUALLY landed (on-device,
      // best-effort) — a clamp/cap shows as actual << target.
      fadeInAfterSeek(1, 350, (actual) =>
        logSeek({ kind: event === "timeout" ? "timeout" : "resolved", clip, ...common, actual, elapsedMs })
      );
    };

    let lastBuf = 0;
    let lastProgressAt = startedAt;
    let recovered = false; // one-shot wedged-source rebuild (see below)
    const id = setInterval(() => {
      const s = seekStateRef.current;
      const now = performance.now();
      // Reaching a FAR target in a long cold clip needs the stream to buffer up to
      // it (~target/3.5 s) — far longer than a flat 12s. So don't bail on a fixed
      // timeout: keep waiting (the "rendering" state is honest) as long as the
      // buffer is still GROWING toward the target. Only give up if the stream
      // genuinely WEDGES (no progress for STALL_MS) or hits a hard ceiling — then
      // land() caps the seek to the buffered end so it can't clamp to the start.
      if (s.buffered > lastBuf + 0.5) {
        lastBuf = s.buffered;
        lastProgressAt = now;
      }
      // WEDGED-SOURCE RECOVERY: a deferred seek whose clip NEVER buffers (buffered
      // stuck at ~0 for seconds — the seg=45 `buf=0` 60s timeout, a torn-down /
      // aborted MediaSource feeding nothing). The keep-alive pump can't revive a
      // dead source, so force ONE clean gapless rebuild at this clip; the fresh
      // source streams from scratch and the next tick re-raises the buffer goal.
      if (!recovered && s.buffered < 1 && now - lastProgressAt > 4_000) {
        recovered = true;
        lastProgressAt = now;
        breadcrumb("audio", "seek.recover_rebuild", { seg: pendingSeek.seg, sentence: pendingSeek.sentence });
        rebuildCurrent();
        return;
      }
      if (s.activeSegment !== pendingSeek.seg) {
        // Still waiting for the target track to become current — but a genuinely
        // wedged stream that never gets there must still time out (ceiling below).
        if (now - startedAt > CEILING_MS) {
          clearInterval(id);
          land("timeout", s.durationFinal ? s.duration : estDur(), !s.durationFinal);
        }
        return;
      }
      trackActiveSince ??= now;
      // Target from the TRUSTWORTHY length when we have it (cache hit / header /
      // endOfStream), else the fixed char ESTIMATE (never the live, still-growing
      // bufferedEnd — that landed a tapped last sentence mid-clip).
      const dur = s.durationFinal ? s.duration : estDur();
      const target = seekTargetSeconds(liveW(), pendingSeek.sentence, dur) ?? 0;
      // Lift back-pressure so the buffer can actually REACH a far target (else it
      // caps ~90s ahead of the parked playhead and strands a beyond-90s sentence —
      // even on a cache hit, the 70s-wait bug).
      setBufferGoal(target + 1);
      const buffered = s.buffered + 0.3 >= target;
      // WEDGE only applies while we're still trying to BUFFER the target: a stream
      // that stops making progress before reaching it. Once buffered, we're no longer
      // waiting on bytes (a cache hit buffers instantly) — only on alignment — so the
      // buffer "not growing" must NOT count as wedged then.
      const wedged = !buffered && now - lastProgressAt > 8_000 && !s.durationFinal;
      // CERTAINTY GATE: land "resolved" only once the length is usable, the target is
      // buffered, AND the start is certain (real aligned time). If certainty never
      // comes, the CEILING below (sized to outlast the ~60s align poll ladder) lands
      // on the best estimate so the UI never hangs (the agreed safety-valve fallback).
      const ready = s.durationFinal || now - trackActiveSince > 1500;
      if (ready && buffered && certain()) {
        clearInterval(id);
        land("resolved", dur, !s.durationFinal);
        return;
      }
      if (wedged || now - startedAt > CEILING_MS) {
        clearInterval(id);
        land("timeout", s.durationFinal ? s.duration : estDur(), !s.durationFinal);
      }
    }, 120);
    return () => {
      clearInterval(id);
      setBufferGoal(0); // a replaced/cancelled seek must not leave the goal raised
    };
    // pendingSeek identity (a new tap) restarts the resolver; seek/play/fade are
    // stable context callbacks. wrapped is read fresh via closure at land() time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSeek]);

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
            onClick={(e) => onTap(i, e)}
            title="Tap a sentence to play from there"
            style={{ cursor: "pointer", margin: "0 -8px", padding: "0 8px", borderRadius: 2 }}
            dangerouslySetInnerHTML={{ __html: wrapped?.[i]?.html ?? seg.html }}
          />
        ))}
      </div>
    ),
    [segments, wrapped, activeSegment, onTap, proseClass]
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

      {/* "Not ready" indicator: while a tapped sentence is being prepared, the
          highlight is already pinned there (override) and the sound has eased
          down — this just says so, instead of leaving the wait unexplained. */}
      {pendingSeek && (
        <div
          data-testid="seek-rendering"
          role="status"
          aria-live="polite"
          style={{
            position: "sticky",
            top: 8,
            zIndex: 2,
            margin: "0 auto 12px",
            width: "fit-content",
            padding: "6px 14px",
            borderRadius: 999,
            fontSize: 13,
            color: "var(--muted)",
            background: "var(--surface-2)",
            boxShadow: "0 1px 6px rgba(0,0,0,0.12)",
          }}
        >
          just a moment… {state.cached ? "fetching" : "rendering"}
        </div>
      )}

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
    </>
  );
}
