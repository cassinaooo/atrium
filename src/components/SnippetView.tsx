"use client";

import { memo, useCallback, useEffect, useMemo, useReducer, useRef, useState, type MouseEvent } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Snippet } from "@/lib/snippets-db";
import { usePlayer } from "@/context/PlayerProvider";
import { useShare } from "@/context/ShareProvider";
import { useListPicker } from "@/context/ListPickerProvider";
import { useConfirm } from "@/context/ConfirmProvider";
import { useSubscription } from "@/context/SubscriptionProvider";
import { useOfflineDownload } from "@/hooks/useOfflineDownload";
import { snippetAudioUrl, segmentTracks, previewSegmentTrack, passageOwnsTrack } from "@/lib/snippet-audio";
import { useVoice } from "@/context/VoiceProvider";
import { notifySnippetRemoved, notifyCollectionChanged } from "@/lib/snippet-events";
import { planReading } from "@/lib/plan-reading";
import { renderMarkdownClient } from "@/lib/render-markdown-client";
import { clipVersion } from "@/lib/clip-version";
import { cleanupRefined } from "@/lib/refine-prompt";
import { completedRefinedMarkdown } from "@/lib/refine-reader";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent, captureError, breadcrumb } from "@/lib/telemetry";
import { haptic } from "@/lib/haptics";
import { logSeek, seekInfo } from "@/lib/seek-debug";
import { useSpokenScroll } from "@/hooks/useSpokenScroll";
import { useAlignment } from "@/hooks/useAlignment";
import { useAlignmentLag } from "@/hooks/useAlignmentLag";
import { wrapSentencesHtml } from "@/lib/wrap-sentences";
import { alignedWeights } from "@/lib/alignment-weights";
import { allStartsDerived, TRUST } from "@/lib/marker-trust";
import { markerStore } from "@/lib/marker-store";
import { feedMarkers, useMarkerVersion, weightsAt } from "@/hooks/useMarkerStore";
import { refiningSentenceKeys } from "@/lib/refining";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { createActor, type Actor } from "xstate";
import { playbackMachine, type PlaybackSnapshot, type PlaybackEffects } from "@/lib/playback-machine";
import { paragraphSettled } from "@/lib/reading-settle";
import { seekTargetSeconds, sentenceSnapSeconds } from "@/lib/sentence-seek";
import { resolveSeekOverride, holdIsCurrent } from "@/lib/seek-override";
import { sentenceStartFraction, activeSentence } from "@/lib/sentence-split";
import { effectiveDuration } from "@/lib/smooth-follow";
import { listenProgress, formatListen } from "@/lib/listen-progress";
import { paragraphLabel, labelTier, leadInMs, isRealPointer, type LabelTier, type PointerDownRec } from "@/lib/sr-reading";
import { isTestPace, TEST_PACE_LEAD_IN_MS } from "@/lib/test-pace";
import { Play, Pause, Sparkle, Share, ArchiveDown, Trash, Pencil, Clock, Restore, Download, Plus, PlusCircle, MinusCircle } from "./atrium-icons";
import { firstName } from "@/lib/display-name";
import {
  loadLastSentence,
  saveLastSentence,
  clearLastSentence,
  hasResumePoint,
  type PlaybackMark,
} from "@/lib/playback-progress";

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

// SR LEAD-IN beat. A user-triggered start that moves focus onto a paragraph —
// Listen, Continue, Restart, or a double-tap on another paragraph — makes a screen
// reader announce it ("Paragraph 12 of 57"). Without a beat the narration talks
// over that announcement. So we hold the narration SILENT for the beat (its length
// scales to the announcement — see leadInMs): the queue is staged PAUSED at the
// target and playback begins only after it. A pause (not encoded silence) is fine
// here because every one of these is a FOREGROUND action starting from a paused/idle
// state — the encoded inter-paragraph hold exists for the BACKGROUNDED auto-advance,
// a different case.

// The paragraph BODY, isolated so its dangerouslySetInnerHTML can only ever be
// re-committed when the html STRING changes. When it shared an element with the
// changing `data-active` attribute, React re-set innerHTML on the active flip —
// replacing the paragraph subtree with identical content, which is invisible to
// the eye but fires children-changed events that made Orca drop its locus of
// focus and narrate page structure OVER the narration (screen-reader gap 2's
// real cause; verified via a MutationObserver + Orca's debug log).
const ParagraphBody = memo(function ParagraphBody({ html }: { html: string }) {
  // aria-hidden: a screen reader NEVER reads passage content — the paragraph's
  // label ("{i} of {n}") is its entire accessible surface; our TTS owns the
  // content (docs/screen-reader-experience.md). Hiding the sentence spans also
  // removes sentence granularity from SR navigation by construction — sentence
  // seek stays pointer-only, keeping the SR interaction to one gesture set.
  return <div aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
});

// One reading paragraph. React.memo so an unchanged paragraph (same html + active
// flag) never re-renders — its dangerouslySetInnerHTML isn't re-committed, so the
// imperative sentence highlight inside survives sibling/parent re-renders (a
// timeupdate, or a newly-streamed paragraph being appended). All callbacks are
// referentially stable (ref-backed useCallbacks in SnippetView), so they never
// break the memo.
//
// The SR interface is a SHADOW element (device round 7 — "the platform is not
// designed for what we're trying to do; let's cheat"): every role we tried
// dragged platform chatter into the announcement (role=button → "button,
// double tap to activate"; aria-roledescription "paragraph"/"" → the word or a
// voiced space artifact). So the paragraph splits in two:
//   • a plain <p class="sr-shadow"> holding ONLY the label — a role-less text
//     node, so assistive tech speaks "N of M" and NOTHING else. It stretches
//     invisibly over the paragraph (a11y focus rect + double-tap center land
//     on the paragraph) and is pointer-events:none.
//   • the real, visual paragraph — aria-hidden, click/keyboard target. A
//     TalkBack double-tap on the shadow synthesizes a tap at its center, which
//     falls THROUGH to this element; SnippetView's click routing recognizes
//     the AT event shape (isRealPointer) and toggles playback, while a real
//     finger keeps sentence-level seek. No listener touches the shadow, so
//     nothing ever marks it clickable to the platform.
// The shadow takes programmatic focus only (tabIndex=-1): focus-on-play,
// re-anchor-on-pause and cursor-follow move DOM focus there, and Enter/Space
// on it toggle — so keyboard reach follows playback.
const ReadingParagraph = memo(function ReadingParagraph({
  index,
  total,
  html,
  active,
  tier,
  onPress,
  onActivate,
}: {
  index: number;
  total: number;
  html: string;
  active: boolean;
  tier: LabelTier;
  // Click — routed in SnippetView: pointer → sentence seek; AT → toggle.
  onPress: (seg: number, e: MouseEvent) => void;
  // Enter/Space on the (programmatically) focused shadow: toggle playback.
  onActivate: (seg: number) => void;
}) {
  return (
    <div style={{ position: "relative" }}>
      {/* The ROUND-7 shadow, restored by owner's call after rounds 10-12: a
          bare text node — no role, no aria-label. This is the only variant
          that provably announced clean labels on device ("Paragraph i of N" /
          "N of M", verbose→terse flip working). The named/empty experiments
          all failed the Android projection (round 11: silent focus + ML
          "detected:" narration; round 12: neither name channel satisfied).
          The shadow's text would carry CSS-derived formatting spans, which
          TalkBack's "Speak text formatting" recites on focus — but `.sr-shadow`
          sets `font-size: 0`, which drops the AbsoluteSizeSpan that gates that
          announcement for web nodes, so it is silenced entirely (globals.css +
          docs/screen-reader-experience.md "round 14b"). */}
      <p
        className="sr-shadow"
        data-testid={`seg-sr-${index}`}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onActivate(index);
          }
        }}
      >
        {paragraphLabel(index, total, tier)}
      </p>
      <div
        data-testid={`seg-${index}`}
        data-active={active ? "true" : undefined}
        aria-hidden="true"
        // KEEP SR FOCUS ON THE SHADOW THROUGH A TAP — the formatting-recital
        // root cause (from the TalkBack source, FocusActor.newItemFocused):
        // TalkBack resets its text-formatting diff history on any a11y-focus
        // change whose source is NOT a swipe (LOGICAL_NAVIGATION) or
        // explore-by-touch (TOUCH_EXPLORATION); a programmatic web focus()
        // reaches it as FOCUS_SYNCHRONIZATION — a reset source. A tap on this
        // NON-focusable paragraph blurs the focused shadow to <body> by browser
        // default (verified in Chromium); our activation/pause re-anchor then
        // focus()es it back — a genuine focus MOVE, so TalkBack resets and the
        // NEXT swipe recites the full "18 pixels color black…" formatting. That
        // is why the owner heard styles re-read on the first swipe after EVERY
        // play event. preventDefault here stops the blur, so focus never leaves
        // the shadow → focusParagraph is a browser no-op (focus() on the focused
        // element fires nothing) → no reset. Styles then recite at most ONCE per
        // session (the unavoidable initial focus-on-play), never per play/pause/
        // toggle. It does NOT suppress the click (verified), so sentence-seek and
        // AT-toggle routing are untouched.
        onPointerDown={(e) => e.preventDefault()}
        onClick={(e) => onPress(index, e)}
        style={{ cursor: "pointer", margin: "0 -8px", padding: "0 8px", borderRadius: 2 }}
      >
        <ParagraphBody html={html} />
      </div>
    </div>
  );
});

export default function SnippetView({
  snippet,
  renderedHtml,
  audioVersion,
  segments: propSegments,
  onExit,
  onContentRefresh,
}: {
  snippet: Snippet;
  renderedHtml: string;
  // Content hash of the spoken text — used as the audio URL's cache-busting
  // token so the browser caches the clip until the snippet's content changes.
  audioVersion: string;
  // Per-paragraph blocks (rendered HTML + audio version), aligned 1:1 with the
  // audio tracks. Empty for a snippet with no spoken content.
  segments: Segment[];
  // "Leave this passage" (archive/delete done). The client overlay closes itself;
  // the deep-link route falls back to navigating home. Default: router.push("/").
  onExit?: () => void;
  // "Re-pull this snippet" (a refine accept / revert changed it). SnippetReader
  // refetches + re-derives the view; default falls back to router.refresh() (the
  // server-rendered route's old behaviour).
  onContentRefresh?: () => void | Promise<void>;
}) {
  const router = useRouter();
  // When SnippetView is driven from client state (overlay / SnippetReader) there is no
  // server segment to refresh and no route to leave — these seams replace router.* so
  // the SAME component works in an overlay and on a route.
  const exit = onExit ?? (() => router.push("/"));
  const contentRefresh = onContentRefresh ?? (() => router.refresh());
  const [busy, setBusy] = useState(false);
  const title = snippet.title || "Untitled passage";
  // The row's archival_status IS the screen variant: an 'inbox' row (a
  // materialized share copy) Saves/Dismisses; an 'archived' row offers
  // "To Collection"; 'active' gets the full action set.
  const isInbox = snippet.archival_status === "inbox";
  const isArchived = snippet.archival_status === "archived";
  // List membership drives the list button (Add ↔ Remove) and hides the
  // individual Archive/Delete icons — items inside a list have no individual
  // lifecycle for now (the list cascades it). Local state so the button flips
  // in place after an add/remove without a refetch.
  const [listId, setListId] = useState<string | null>(snippet.list_id ?? null);
  // Re-sync when a contentRefresh delivers a new snippet object (the React
  // "adjust state when a prop changes" pattern — no effect, no extra render of
  // stale state).
  const [prevPropListId, setPrevPropListId] = useState<string | null>(snippet.list_id ?? null);
  if ((snippet.list_id ?? null) !== prevPropListId) {
    setPrevPropListId(snippet.list_id ?? null);
    setListId(snippet.list_id ?? null);
  }
  const inList = listId !== null;

  // ----- Resume "continue where you left off" ------------------------------
  // The last sentence we ACTUALLY played audio for, persisted per snippet
  // (device-local). Loaded on mount, then kept live as playback advances
  // (recordMark, fed by the highlight loop) so pausing mid-snippet flips the
  // primary button to Continue. canResume gates the Continue label + the
  // restart icon — the very start (0,0) stays plain "Listen".
  const [lastMark, setLastMark] = useState<PlaybackMark | null>(null);
  useEffect(() => {
    // localStorage can only be read after mount (SSR has none), so the resume
    // mark loads here rather than in render — wrapped in a nested function to
    // keep the read off the effect body, matching InboxNotificationGate.
    const load = () => setLastMark(loadLastSentence(snippet.id));
    load();
  }, [snippet.id]);
  const canResume = hasResumePoint(lastMark);

  // Playback is owned by the global PlayerProvider (one shared <audio> + the
  // persistent MiniPlayer). Play enqueues this snippet's PARAGRAPHS as a queue
  // so you can listen piece-by-piece, with the current paragraph highlighted
  // below (current track index === highlighted paragraph).
  const { state, clock, playQueue, primeQueue, playSnippet, goTo, toggle, seek, play: resumePlayback, pause, fade, fadeInAfterSeek, setBufferGoal, rebuildCurrent, registerScrubCommit, seekUi, setSeekUi, clear: clearPlayer } =
    usePlayer();
  const { openShare } = useShare();
  const { openListPicker } = useListPicker();
  const confirm = useConfirm();
  // Subscription gate — `free` has no TTS/refine. requireAccess shows the paywall
  // (and returns false) instead of starting playback / a refine. canPlay ALSO
  // gates the resume-point queue staging below: staging fetches clips that can
  // replay from the browser's immutable HTTP cache without ever hitting the
  // server's 403, and it surfaces the docked MiniPlayer — whose play button has
  // no gate of its own. (Found in pairwise testing: a demo-expired user kept
  // playing recently-cached audio through the docked player.)
  const { requireAccess, canPlay } = useSubscription();
  // The user's chosen TTS voice (synced, server-seeded). Threaded into the audio
  // URLs so playback synthesizes/caches in that voice; only added to the URL when
  // non-default (see snippet-audio.voiceParam), so default-voice URLs are unchanged.
  const { voice } = useVoice();

  // ----- Offline download --------------------------------------------------
  // Warming the reader's data cache so this passage reads with no network.
  const offline = useOfflineDownload(snippet);
  const downloading = offline.status === "downloading";

  // Editing/refining changes the content, so it invalidates a downloaded copy.
  // Warn first, and bust the offline copy on confirm. Returns false to abort.
  async function confirmBustIfDownloaded(action: "edit" | "refine"): Promise<boolean> {
    if (!offline.available) return true;
    const ok = await confirm({
      title: action === "edit" ? "Edit this passage?" : "Refine this passage?",
      message: `It's saved for offline listening — ${
        action === "edit" ? "editing" : "refining"
      } it will remove the offline copy.`,
      confirmLabel: "Continue",
      danger: false,
    });
    if (ok) await offline.remove();
    return ok;
  }

  async function removeOffline() {
    if (
      await confirm({
        title: "Remove offline copy?",
        message: "This passage was downloaded for listening offline. Remove?",
        confirmLabel: "Remove",
      })
    ) {
      await offline.remove();
    }
  }

  // ----- Refine state ------------------------------------------------------
  const [phase, setPhase] = useState<RefinePhase>("idle");
  const [instructions, setInstructions] = useState("");
  // When iterating ("Refine further"), the run's base is the CURRENT refined
  // text instead of the canonical body.
  const [iterate, setIterate] = useState(false);
  const [streamText, setStreamText] = useState("");
  const [refineError, setRefineError] = useState<string | null>(null);
  const promptVersionRef = useRef<string>("unknown");
  const appliedTextRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const refining = phase === "streaming" || phase === "applying" || phase === "error";

  // Stable handle to the player's hard-stop for effects (clearPlayer is rebuilt each
  // render). Refining/reverting and leaving the passage all stop + dismiss the player.
  const clearPlayerRef = useRef(clearPlayer);
  clearPlayerRef.current = clearPlayer;

  // Pending SR lead-in beat (see leadInMs): the deferred "start playing" timer.
  // Cancelled by a superseding start, an in-place pause/toggle, or leaving the passage.
  const leadInRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearLeadIn = useCallback(() => {
    if (leadInRef.current != null) {
      clearTimeout(leadInRef.current);
      leadInRef.current = null;
    }
  }, []);

  // SEAMLESS PROMOTE HANDOFF: when a refine completes WHILE its preview is playing,
  // we keep the audio going (the preview clips are byte-identical to the saved ones —
  // same content hash) and only turn REAL forced alignment on. But flipping alignment
  // on mid-clip would withhold the playing paragraph's scrubber/markers ("--:--",
  // lost timestamps) until its alignment lands. So we HOLD alignment off for the
  // paragraph that was playing at promote, and let it turn on at the NEXT paragraph
  // boundary. Null = no hold (normal). Set to the active seg at promote.
  const [alignmentHoldSeg, setAlignmentHoldSeg] = useState<number | null>(null);
  // Stop + dismiss the docked player and forget the resume point — the passage's
  // audio queue is about to become invalid (its content/identity is changing on a
  // refine / promote / revert) and a resume mark from the old content must not
  // relaunch at the wrong place. Clearing the mark also stops the open-time resume
  // staging from re-firing (it bails when there's no mark).
  const resetPlaybackForContentChange = useCallback(() => {
    clearPlayerRef.current();
    clearLastSentence(snippet.id);
    setLastMark(null);
    setAlignmentHoldSeg(null);
  }, [snippet.id]);

  // While refining, "Refine with LLM" streams its output INTO the standard reading
  // view (one code path): we re-derive reading segments from the streamed text every
  // chunk and play them through the same player/highlight/scrubber a saved passage
  // uses. The refined text isn't persisted until the run COMPLETES (all-or-nothing
  // promote), so each paragraph's audio is content-addressed via the preview route
  // (text in the POST body, synth-on-miss) — the SAME cache the post-promote snippet
  // queue hits, so the handoff is a cache hit. Only COMPLETED paragraphs are surfaced
  // (the in-progress tail is excluded — see completedRefinedMarkdown); once the stream
  // is done every paragraph is included.
  // Compute the COMPLETED-paragraph prefix cheaply (string ops, no marked) every
  // render; it only CHANGES when a new paragraph closes. Keying the expensive
  // derivation (cleanupRefined + planReading + render + wrap) on THIS instead of the
  // raw streamText means it runs once per paragraph, not once per stream chunk — the
  // fix for the long-doc main-thread freeze (chunks arrive dozens/sec).
  const completedRefined =
    refining && streamText ? completedRefinedMarkdown(streamText, phase === "streaming") : "";
  const streamPlan = useMemo(
    () => (completedRefined ? planReading(cleanupRefined(completedRefined)) : null),
    [completedRefined]
  );

  // The reading segments + audio tracks the whole view runs on. Saved passage → the
  // server-derived prop; live refine → the streamed completed-prefix derivation (same
  // shape) with content-addressed preview tracks. Memoized so the reading body stays
  // referentially stable across the ~4Hz timeupdate re-renders.
  const segments: Segment[] = useMemo(
    () =>
      streamPlan
        ? streamPlan.map((s) => ({
            html: renderMarkdownClient(s.raw),
            audioVersion: clipVersion(s.spoken),
            wordCounts: s.wordCounts,
            weights: s.weights,
          }))
        : propSegments,
    [streamPlan, propSegments]
  );
  const tracks = useMemo(
    () =>
      streamPlan
        ? streamPlan.map((s, i) => previewSegmentTrack(snippet.id, title, i, s.spoken, voice))
        : segmentTracks(snippet.id, title, segments, voice),
    [streamPlan, snippet.id, title, segments, voice]
  );

  // Once contentRefresh() delivers the snippet with OUR applied text, hand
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
      // SEAMLESS handoff: the view swaps to the saved segments now (identical content,
      // so the memoized paragraphs don't even re-render), and the audio keeps playing —
      // the engine's preview queue is byte-identical to the saved clips, so there's
      // nothing to rebuild. If a paragraph is currently loaded/playing, HOLD real
      // alignment off for it (it finishes on the estimate, no mid-clip withhold); the
      // next paragraph boundary turns alignment on cleanly. This replaces the old
      // hard-stop that was a workaround for the disruptive mid-clip swap.
      if (passageOwnsTrack(currentTrackRef.current?.groupId, snippet.id)) {
        setAlignmentHoldSeg(activeSegmentRef.current);
      }
    }
  }, [phase, snippet.refined_markdown, snippet.id]);

  // Which paragraph is playing right now — drives highlight + auto-scroll. Both the
  // saved-passage tracks AND the live refine-stream preview tracks carry
  // groupId === snippet.id, so this one mapping covers both.
  const currentTrack = state.tracks[state.currentIndex];
  const activeSegment =
    currentTrack?.groupId === snippet.id ? currentTrack.segmentIndex ?? null : null;
  // Live mirror for the promote handoff effect (which reads it via a ref to avoid
  // depending on activeSegment).
  const activeSegmentRef = useRef(activeSegment);
  activeSegmentRef.current = activeSegment;

  // The seamless-promote alignment hold releases at the NEXT paragraph boundary: once
  // playback leaves the held paragraph, real alignment turns on for everything after.
  useEffect(() => {
    const release = () => {
      if (alignmentHoldSeg != null && activeSegment != null && activeSegment !== alignmentHoldSeg) {
        setAlignmentHoldSeg(null);
      }
    };
    release();
  }, [activeSegment, alignmentHoldSeg]);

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
    setWrapped(
      segments.length
        ? segments.map((s) => wrapSentencesHtml(s.html, s.wordCounts, { markers: true }))
        : null
    );
    // contentKey already captures the only relevant change in `segments`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentKey]);

  // Forced-alignment upgrade (feature-flagged; estimate is the default floor).
  // Fetch real per-sentence timestamps for the paragraphs being read, then express
  // them as per-sentence DURATION weights so the SAME estimate consumers below
  // (highlight, scrubber snaps, tap-to-seek) use the real ~16 ms times with no
  // other change. A miss / low-confidence span falls back to the estimate.
  // Forced alignment keys off the SAVED snippet, which during a live refine doesn't
  // hold the streamed text yet — so streaming playback is estimate-mode (the default
  // floor, which drives highlight/scrubber/seek). Real alignment lights up after the
  // run promotes + contentRefresh swaps in the saved segments.
  const alignmentEnabled =
    isAlignmentEnabled() &&
    !streamPlan &&
    // Right after a seamless promote, the paragraph that was playing stays on the
    // estimate until the next boundary (no mid-clip alignment withhold).
    !(alignmentHoldSeg != null && activeSegment === alignmentHoldSeg);
  // Live mirror for buildSnapshot's audio-certainty gate: the actor's TICK loop closes
  // over a render-0 buildSnapshot, so it must read the EFFECTIVE flag (off while
  // streaming) from a ref, not a stale captured const — else a streamed non-zero
  // sentence seek would wait on alignment that never comes.
  const alignmentOnRef = useRef(alignmentEnabled);
  alignmentOnRef.current = alignmentEnabled;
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
    voice,
  });

  // The global MarkerStore is the SINGLE live, monotonic source of progressive-trust
  // markers — every reading-view surface (highlight weights, scrubber gate/snaps, pulsing)
  // reads off it instead of each re-deriving inline. Reset per passage, then fold the live
  // alignment state in (estimate floor always; canonical/partial alignment-on only). The
  // `version` bump drives the version-keyed memos below; the rAF highlight reads it
  // transiently. Estimate mode is unchanged (markers carry `weights === baseWeights`).
  const markerVersion = useMarkerVersion();
  useEffect(() => {
    markerStore.getState().reset();
  }, [snippet.id]);
  useEffect(() => {
    feedMarkers(markerStore, { segments, alignments, alignReady, enabled: alignmentEnabled });
  }, [segments, alignments, alignReady, alignmentEnabled]);

  // Best-available display weights per segment, sourced from the store (the char-estimate
  // floor until a real object upgrades them). `markerVersion` re-derives as markers land.
  const weightsBySegment = useMemo(
    () => segments.map((s, i) => weightsAt(i, s.weights)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- weightsAt reads the store; markerVersion gates freshness
    [segments, markerVersion]
  );

  // Benchmark how far markers lag behind audio per clip (alignment-on only) — the
  // co-located-synth before/after metric. Reads milestones off the MarkerStore + the
  // player's audio-ready signal; fires `align.lag` once per engaged segment.
  useAlignmentLag({
    enabled: alignmentEnabled,
    engagedSegments,
    activeSegment,
    durationFinal: state.durationFinal,
    cached: state.cached,
    markerVersion,
    exhausted: alignExhausted,
  });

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
    return refiningSentenceKeys({
      // Estimate-only mode (alignment off): nothing is "refining" — there's no
      // real-timestamp upgrade to wait for, so sentences never breathe.
      requested: alignmentEnabled ? refiningSegments : [],
      rendered: wrapped != null,
      counts: segments.map((s) => s.wordCounts.length),
      // A sentence stops breathing once the STORE marks its start RESOLVED (≥ derived).
      // The "fetching" case (no marker yet) reads 0 ⇒ still breathing.
      isResolved: (seg, i) => (markerStore.getState().getMarkers(seg)?.startTrust[i] ?? 0) >= TRUST.derived,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the store; markerVersion gates freshness
  }, [alignmentEnabled, refiningSegments, wrapped, segments, markerVersion]);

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
  // `holdActive` (below) recomputes DURING RENDER from the live playhead to release the
  // post-seek hold the instant playback reaches the tapped sentence. Since the playhead
  // now lives in the out-of-React clock (no per-tick re-render), subscribe to it ONLY
  // while a hold is pending, forcing the ~4–8Hz re-renders that drive the release. This
  // window is a second or two per tap — steady playback stays render-free.
  const [, forceHoldTick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (postSeekHold == null) return;
    return clock.subscribe(forceHoldTick);
    // clock is a stable session ref; forceHoldTick is stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postSeekHold]);
  // The most recent seek the user requested, set SYNCHRONOUSLY at request time (a tap
  // or scrub release) — before the seek's async land()/currentTime updates land a
  // render later. The stale-hold guard above compares postSeekHold against this so a
  // previous tap's lingering hold can't re-pin the highlight.
  const lastSeekTargetRef = useRef<{ seg: number; sentence: number } | null>(null);
  // The hold is RELEASED (derived, no setState) the instant the time-estimate
  // reaches the tapped sentence — then the estimate continues forward seamlessly
  // with no backward jump. (The state itself is dropped by the timeout effect
  // below; this just stops applying it the moment playback catches up.)
  const holdActive =
    postSeekHold != null &&
    // STALE-HOLD GUARD: a rapid second tap leaves the PREVIOUS tap's postSeekHold in
    // React state for a frame; once this (e.g. backward) seek drops currentTime below
    // that stale target, its estimate-caught test below re-activates it and flashes
    // the OLD sentence (confirmed on preview: tap s2 flashed the prior tap's s6). Only
    // honour the hold when it matches the LATEST requested seek (tracked in a ref set
    // synchronously at request time), so a stale hold is inert until land() updates it.
    holdIsCurrent(postSeekHold, lastSeekTargetRef.current) &&
    !(() => {
      if (activeSegment !== postSeekHold.seg) return false;
      const sw = weightsBySegment[activeSegment] ?? [];
      // Same stable-denominator rule as the highlight: a non-final (cold, growing)
      // duration would make the estimate overshoot, so use the char estimate then.
      const dur = effectiveDuration(state.durationFinal ? state.duration : NaN, sw);
      const progress = dur > 0 ? Math.min(1, Math.max(0, clock.getTime() / dur)) : 0;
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
  const seekOverride = resolveSeekOverride({
    pendingSeek,
    previewSentence: seekUi.previewSentence,
    seeking: seekUi.seeking,
    activeSegment,
    hold: holdActive ? postSeekHold : null,
  });

  // Safety net: never hold the highlight hostage. The hold normally stops applying
  // the moment the estimate catches up (holdActive above); this drops the stale
  // state after a timeout in case it never does (a capped far seek, or a badly-off
  // duration estimate) so playback's real position can light up.
  useEffect(() => {
    if (!postSeekHold) return;
    const id = setTimeout(() => setPostSeekHold(null), 4000);
    return () => clearTimeout(id);
  }, [postSeekHold]);

  // ----- Resume staging ----------------------------------------------------
  // Opening a passage that has a saved last-sentence STAGES its queue PAUSED at
  // that spot — so the docked player appears for THIS passage showing where you
  // left off (switching the player here, pausing whatever was playing). A fresh
  // passage (no mark) stays player-less until you press Listen. Runs once per
  // passage; never disturbs a passage you're already controlling.
  const stagedRef = useRef<string | null>(null);
  const [primePending, setPrimePending] = useState<PlaybackMark | null>(null);
  // True while the passage is STAGED paused at its resume point and playback hasn't
  // started — suppresses the reading-view auto-scroll so opening never yanks the
  // view (the highlight still paints; the scrubber still sits at the sentence).
  const [stagedHold, setStagedHold] = useState(false);
  const currentTrackRef = useRef(currentTrack);
  currentTrackRef.current = currentTrack;

  // Fully dismount the player when LEAVING this passage (overlay close / back to home /
  // forward to edit). The docked MiniPlayer is global + scoped to the on-screen passage,
  // so without this it just hides while the audio keeps playing — an orphaned, uncontrollable
  // clip. On unmount, if this passage still owns the playing queue, hard-stop + dismiss it.
  useEffect(() => {
    return () => {
      clearLeadIn(); // don't let a pending lead-in resume fire after we leave
      if (passageOwnsTrack(currentTrackRef.current?.groupId, snippet.id)) clearPlayerRef.current();
    };
    // Unmount-only; reads live values via refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (stagedRef.current === snippet.id) return;
    if (refining || !tracks.length) return;
    if (!canPlay) return; // free tier: no staging → no docked player → no ungated play
    const mark = loadLastSentence(snippet.id);
    if (!mark || !hasResumePoint(mark)) return;
    stagedRef.current = snippet.id;
    // Already playing/loaded in this passage? Leave it be (don't pause yourself).
    if (passageOwnsTrack(currentTrackRef.current?.groupId, snippet.id)) return;
    primeQueue(tracks, Math.min(mark.seg, tracks.length - 1));
    // Suppress the follow-scroll NOW, the instant we stage — the staged paragraph
    // becomes the active segment immediately (before its audio length is known), so
    // the highlight nudge would otherwise yank the view during the cold-synth wait.
    setStagedHold(true);
    setPrimePending(mark);
  }, [snippet.id, tracks, refining, primeQueue, canPlay]);

  // Once the staged paragraph is the active clip and its length is trustworthy,
  // move the PAUSED playhead to the saved sentence so the docked scrubber + the
  // text highlight sit exactly where you left off (the seek positions currentTime,
  // which drives both). Bails the moment you start playing — you've taken over.
  useEffect(() => {
    const mark = primePending;
    if (!mark) return;
    // Nested fn keeps the setState off the effect body (react-hooks/set-state-in-effect).
    const position = () => {
      if (state.isPlaying) return setPrimePending(null); // taken over — stop staging
      if (activeSegment !== mark.seg || !state.durationFinal) return;
      const w = weightsBySegment[mark.seg] ?? [];
      const target = seekTargetSeconds(w, mark.sentence, state.duration) ?? 0;
      if (target > 0) seek(target);
      setPostSeekHold({ seg: mark.seg, sentence: mark.sentence }); // pin highlight (scroll already suppressed since prime)
      setPrimePending(null);
    };
    position();
  }, [primePending, activeSegment, state.isPlaying, state.durationFinal, state.duration, weightsBySegment, seek]);

  // The staged hold ends the moment playback starts — from then on the reading
  // view follows the spoken sentence as usual. (Nested fn keeps the setState off
  // the effect body — react-hooks/set-state-in-effect.)
  useEffect(() => {
    const clear = () => stagedHold && state.isPlaying && setStagedHold(false);
    clear();
  }, [state.isPlaying, stagedHold]);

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
    const markers = markerStore.getState().getMarkers(activeSegment);
    return markers ? allStartsDerived(markers) : false;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reads the store; markerVersion gates freshness
  }, [alignmentEnabled, activeSegment, alignExhausted, markerVersion]);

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

  // Live mirror of isPlaying so the highlight callback (memoized, NOT keyed on
  // isPlaying) can gate persistence without re-creating on every play/pause.
  const isPlayingRef = useRef(state.isPlaying);
  isPlayingRef.current = state.isPlaying;

  // Persist the last sentence we ACTUALLY played audio for. The highlight loop
  // fires once per sentence as playback advances; recording it while playing
  // captures the furthest point reached. setState only on a real change so the
  // ~4Hz timeupdate re-renders don't churn (the memoized body stays stable).
  const recordMark = useCallback(
    (seg: number, sentence: number) => {
      saveLastSentence(snippet.id, { seg, sentence });
      setLastMark((prev) =>
        prev && prev.seg === seg && prev.sentence === sentence ? prev : { seg, sentence }
      );
    },
    [snippet.id]
  );

  // Log the highlight track (queryable + local), so a "previous sentence lit up
  // for a beat after I tapped" is visible after the fact — `src=override` is what
  // the user pinned (tap/drag/hold), `src=estimate` is the time-driven guess.
  const onHighlight = useCallback(
    (h: {
      segment: number;
      index: number;
      source: "override" | "estimate";
      scrollTarget?: number;
      scrollFrom?: number;
      mode?: "seek" | "follow" | "idle";
    }) => {
      const clip = segments[h.segment]?.audioVersion;
      // NOTE: this fires on EVERY spoken-sentence change (several times a paragraph).
      // It used to do a `document.querySelector` + `textContent` read here to attach the
      // sentence's PII text to the log — removed: the per-change DOM read was pure
      // battery/telemetry overhead on the hot playback path, and seg+sentence already
      // identify the highlight for the tap-mapping diagnosis.
      logSeek({ kind: "highlight", seg: h.segment, sentence: h.index, source: h.source, clip, duration: state.duration });
      trackEvent("seek.highlight", {
        info: `${seekInfo({ seg: h.segment, sentence: h.index, duration: state.duration, clip })} src=${h.source}`,
        seg: h.segment, sentence: h.index, source: h.source, clip: clip ?? null,
      });
      // Where the highlight change scrolled to (esp. mode=seek = holding the scrubber).
      if (h.scrollTarget != null) {
        const target = Math.round(h.scrollTarget);
        const from = h.scrollFrom != null ? Math.round(h.scrollFrom) : null;
        trackEvent("highlight.scroll", {
          info: `seg=${h.segment} s=${h.index} mode=${h.mode ?? "follow"} from=${from ?? "?"} to=${target} src=${h.source}`,
          seg: h.segment, sentence: h.index, mode: h.mode ?? "follow", from, to: target, source: h.source,
        });
      }
      // Remember the furthest sentence we've actually played, so a later visit
      // can offer Continue. Only while audio is playing (a paused override pin
      // isn't "played"); recordMark is a no-op until it advances.
      if (isPlayingRef.current) recordMark(h.segment, h.index);
      // `medium` haptic on a real SENTENCE SWITCH while playing — only the time
      // estimate (not a tap/drag override, which already buzzed on contact/detent).
      // requireActive: this fires autonomously, so DON'T buzz a pocketed/backgrounded
      // phone — only when the page is visible + focused.
      if (h.source === "estimate" && isPlayingRef.current) haptic("medium", { requireActive: true });
    },
    [segments, state.duration, recordMark]
  );

  useSpokenScroll({
    bodyRef,
    activeSegment,
    // The playhead comes from the out-of-React clock store now (no per-tick re-render);
    // the hook's rAF reads it each frame and re-bases its extrapolation on a change.
    clockSource: clock.getTime,
    // Wake the follow loop on a playhead move so a paused seek/scrub still re-settles the
    // highlight (no React commit rides the clock anymore). No-op while playing/idle.
    clockSubscribe: clock.subscribe,
    duration: state.duration,
    durationFinal: state.durationFinal,
    isPlaying: state.isPlaying,
    weights: weightsBySegment,
    override: seekOverride,
    seeking: seekUi.seeking,
    suppressScroll: stagedHold,
    refining: refiningKeys,
    onHighlight,
    // Transient per-frame read of the store's display weights → the highlight tracks a
    // marker upgrade on the next rAF tick (estimate mode reads === baseWeights, unchanged).
    markerSource: { weightsAt: (seg) => markerStore.getState().getMarkers(seg)?.weights },
  });

  // Start playback at the START of paragraph `seg` with the SR lead-in beat: focus
  // the paragraph so a screen reader announces it, position there PAUSED (silence —
  // no blip), and begin the narration only after the beat. The beat's length scales
  // to the announcement (leadInMs): ~1s for the first two (full / terse), 0.7s once
  // the labels are minimal. Owner's call: these all resume at the PARAGRAPH start.
  // When this passage is already the active queue, primeQueue(seg) would NOT
  // reposition (same tracks + possibly same index no-op), so jump to the clip and
  // seek to its start explicitly; otherwise build the queue there staged-paused.
  function startWithLeadIn(seg: number) {
    const s = Math.min(seg, tracks.length - 1);
    const announcement = focusParagraph(s);
    clearLeadIn();
    if (tracks.length && passageOwnsTrack(currentTrack?.groupId, snippet.id)) {
      goTo(s);
      seek(0);
      pause();
    } else {
      primeQueue(tracks, s);
    }
    leadInRef.current = setTimeout(() => {
      leadInRef.current = null;
      resumePlayback();
      // Playwright pacing: `test-pace=1` shrinks the beat to a short-but-nonzero
      // stub (src/lib/test-pace.ts) — the SR specs set no cookie and keep it real.
    }, isTestPace() ? TEST_PACE_LEAD_IN_MS : leadInMs(announcement));
  }

  function play() {
    if (!requireAccess("play")) return; // free tier → paywall, no playback
    if (tracks.length) startWithLeadIn(0);
    else {
      playSnippet({
        id: snippet.id,
        title,
        url: snippetAudioUrl(snippet.id, audioVersion, { voice }),
      });
      focusParagraph(0);
    }
  }

  // Continue from where we left off — resumes at the START of the saved paragraph
  // (owner's call: paragraph-level resume), with the SR lead-in beat so a screen
  // reader announces the paragraph before the narration begins.
  function continuePlayback() {
    if (!requireAccess("play")) return; // free tier → paywall, no playback
    if (!lastMark) return play();
    setPrimePending(null); // we're taking over — drop any pending staged positioning
    startWithLeadIn(lastMark.seg);
  }

  // Restart from the top: forget the resume point and play from clip 0, with the
  // lead-in beat (startWithLeadIn reliably repositions to the clip start).
  function restartFromTop() {
    if (!requireAccess("play")) return; // free tier → paywall, no playback
    clearLastSentence(snippet.id);
    setLastMark(null);
    setPrimePending(null);
    if (tracks.length) startWithLeadIn(0);
    else play();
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

  // The live player/alignment snapshot the playback machine reasons over — built from
  // the same refs the (former) resolver read, so it's correct at REQUEST time AND inside
  // the machine's 120ms TICK loop. `sameClip` = the target is the active clip (activeSegment
  // is null when this snippet isn't playing, so a non-active seg is never "same"). `certain`
  // is the audio-certainty gate (sentence 0 / estimate-mode / a real aligned start); `dur`
  // is the trustworthy length when final, else the char estimate.
  const buildSnapshot = (seg: number, sentence: number): PlaybackSnapshot => {
    const s = seekStateRef.current;
    const w = weightsRef.current[seg] ?? [];
    const dur = s.durationFinal ? s.duration : effectiveDuration(NaN, w);
    const target = seekTargetSeconds(w, sentence, dur) ?? 0;
    // PROGRESSIVE-TRUST gate (was the canonical-only `sentenceStartCertain`): the start is
    // "known" at >= `derived` — a REAL aligned time, a streaming partial's own start OR derived
    // from the PREVIOUS sentence's known end (marker-trust.ts). Read from the single MarkerStore
    // source — `getState()` is live, so it's correct at REQUEST time AND inside the machine's
    // TICK loop (which rebuilds this snapshot). So a cold seek — incl. the LAST sentence, whose
    // start ≈ the prior sentence's end — lands as soon as that boundary finalizes mid-synth,
    // not when the late canonical /align object arrives. Consistent with breathing/scrubber.
    const certain =
      sentence === 0 ||
      !alignmentOnRef.current ||
      (markerStore.getState().getMarkers(seg)?.startTrust[sentence] ?? TRUST.estimate) >= TRUST.derived;
    return {
      now: performance.now(),
      sameClip: s.activeSegment === seg,
      activeSegment: s.activeSegment,
      durationFinal: s.durationFinal,
      duration: dur,
      buffered: s.buffered,
      target,
      certain,
    };
  };

  // "Play from this sentence" — a TEXT TAP or SCRUBBER RELEASE (`via`). `resume` is set
  // by the scrubber (it fades+pauses while you drag). This now just sends REQUEST to the
  // playback machine, which decides immediate-vs-deferred and drives the engine; the
  // machine is recoverable from every state, so a newer tap/release cleanly supersedes (#130).
  function seekToSentence(
    seg: number,
    sentence: number,
    opts: { via: "tap" | "scrub"; resume?: boolean; text?: string; hit?: boolean }
  ): void {
    const { via, resume = false, text, hit = true } = opts;
    // `hard` haptic on a tap-to-seek of a sentence — a state-changing pointer-down,
    // like every button. (The reading body is a plain div, excluded from the global
    // listener, and this only fires when a tap actually resolves a seek; a scrub
    // release shouldn't double-buzz.)
    if (via === "tap") haptic("hard");
    // Record the latest requested target synchronously so the stale-hold guard can
    // tell a previous tap's lingering postSeekHold from this one (prevents the
    // highlight flashing the prior tapped sentence on a rapid/backward re-tap).
    lastSeekTargetRef.current = { seg, sentence };
    const clip = segments[seg]?.audioVersion;
    const w = weightsBySegment[seg] ?? [];
    const frac = sentenceStartFraction(w, sentence);
    const snapshot = buildSnapshot(seg, sentence);
    const viaSuffix = via === "scrub" ? " via=scrub" : "";
    // Mirror the machine's canLandImmediate purely for the telemetry `deferred` flag.
    const immediate =
      snapshot.sameClip && snapshot.durationFinal && snapshot.certain && snapshot.buffered + 0.3 >= snapshot.target;
    // The machine state we're requesting FROM (idle/acquiring/playing/paused) — context
    // for whether a request restarted a stuck/desynced player (#130).
    const fromState = String(playbackRef.current?.getSnapshot().value ?? "none");
    playbackRef.current?.send({ type: "REQUEST", target: { seg, sentence, via, resume }, snapshot });
    // Request-to-play: a user tap / scrub-release entered the playback machine. Its own
    // queryable event (separate from seek.tap's seek-target detail) so the request→
    // acquire→play→land lifecycle is legible alongside the audio.* element events.
    // bool fields as STRINGS (the Sentry log reader can't render booleans → null).
    trackEvent("audio.request", {
      seg, sentence, via, fromState,
      resume: resume ? "1" : "0",
      deferred: immediate ? "0" : "1",
      certain: snapshot.certain ? "1" : "0",
    });
    trackEvent("seek.tap", {
      info: seekInfo({ seg, sentence, frac, target: snapshot.target, duration: snapshot.duration, cached: state.cached, clip, text, hit }) + viaSuffix,
      seg, sentence, frac, target: snapshot.target, deferred: !immediate, cached: state.cached, clip: clip ?? null, hit, text: text ?? null,
    });
    logSeek({ kind: immediate ? "immediate" : "deferred", seg, sentence, frac, clip, text, target: snapshot.target, duration: snapshot.duration });
  }

  // Stable onClick for the memoized body: route through a ref holding the latest
  // closure (the body is memoized to survive ~4Hz timeupdate re-renders).
  const tapRef = useRef<(seg: number, e: MouseEvent) => void>(() => {});
  tapRef.current = (seg, e) => {
    const { index: sentence, text, hit } = sentenceOf(e);
    seekToSentence(seg, sentence, { via: "tap", text, hit });
  };

  // ----- Screen-reader interaction (docs/screen-reader-experience.md) -------
  // The SR interface is the per-paragraph SHADOW <p> (see ReadingParagraph):
  // role-less text stops, so the platform appends no chatter. "Is a screen
  // reader active?" isn't detectable on the web, but the EVENT SHAPE is:
  // a real finger tap fires pointerdown just before its click; a TalkBack
  // double-tap synthesizes `pointerType:"mouse"` with a 0–1ms press (measured
  // on-device via sr.probe) — isRealPointer() keys on both (type + duration)
  // and routes clicks on the real paragraph: pointer → sentence seek,
  // AT → play/pause toggle.
  const lastPointerRef = useRef<PointerDownRec | null>(null);
  // Record EVERY pointerdown, document-wide (capture): the AT-vs-real decision
  // is needed for clicks on the docked player / masthead too (the rescue below),
  // not just the prose — a real finger tap anywhere must classify as real.
  useEffect(() => {
    const down = (e: PointerEvent) => {
      lastPointerRef.current = { at: performance.now(), pointerType: e.pointerType ?? "", upAt: null };
    };
    const up = () => {
      if (lastPointerRef.current) lastPointerRef.current.upAt = performance.now();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
    };
  }, []);
  // Paragraph labels get terser as the session goes on: the 1st announcement is
  // full ("Paragraph 14 of 27"), the 2nd terse ("14 of 27"), the rest minimal
  // ("14") — see labelTier. `announceCount` = how many DISTINCT paragraphs the
  // session has announced; it only rises on a PROGRAMMATIC focus of a new
  // paragraph (focus-on-play / re-anchor / cursor-follow) — TalkBack swipes fire
  // no DOM event, so we can't count them (they read whatever tier is baked, which
  // during playback tracks the cursor-follow tick). Persisted in a ref so
  // re-anchoring the SAME paragraph (or a spurious blur→refocus) never re-counts.
  //
  // The currently-focused shadow (`labelFreeze`) shows its ANNOUNCE tier
  // (labelTier(announceCount)); every other shadow shows the NEXT tier
  // (labelTier(announceCount + 1)) — the tier the reader will hear if they move to
  // it. The focused one's text is therefore stable while it stays focused (its
  // tier can't change without focus moving on), so mutating-the-focused-node
  // re-announcements can't happen — no explicit freeze needed. And because the
  // tier only ever gets TERSER, a followed shadow never flips BACK to full (the
  // round-8 "Paragraph 9 of 27 every tick" bug is structurally impossible here).
  const announceCountRef = useRef(0);
  const lastAnnouncedRef = useRef<number | null>(null);
  const [announceCount, setAnnounceCount] = useState(0);
  const [labelFreeze, setLabelFreeze] = useState<number | null>(null);
  // Returns the 1-based announcement number for THIS focus (so the caller can
  // scale the lead-in pause to the announcement length via leadInMs).
  const focusParagraph = useCallback((seg: number): number => {
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-testid="seg-sr-${seg}"]`);
    if (!el) return announceCountRef.current;
    // preventScroll: useSpokenScroll owns the reading view's scroll position.
    // Focus RESIDES here (an announce-then-release blur was tried in round 10
    // and device-disproven: a plain blur dropped TalkBack's a11y focus to the
    // page root — "Brave Atrium Web View", navigation from scratch). Residency
    // is safe now that the shadow has NO text runs for a swipe to recite.
    el.focus({ preventScroll: true });
    if (lastAnnouncedRef.current !== seg) {
      lastAnnouncedRef.current = seg;
      announceCountRef.current += 1;
      setAnnounceCount(announceCountRef.current);
    }
    setLabelFreeze(seg);
    return announceCountRef.current;
  }, []);
  // Track the currently-focused shadow (its ANNOUNCE tier is frozen while focused);
  // clear on blur so every other shadow reverts to the NEXT tier. announceCount /
  // lastAnnounced are NOT reset — the count is monotonic across the session.
  useEffect(() => {
    if (labelFreeze == null) return;
    const el = bodyRef.current?.querySelector<HTMLElement>(`[data-testid="seg-sr-${labelFreeze}"]`);
    if (!el) return;
    const unfreeze = () => setLabelFreeze((cur) => (cur === labelFreeze ? null : cur));
    el.addEventListener("blur", unfreeze);
    return () => el.removeEventListener("blur", unfreeze);
  }, [labelFreeze]);

  // Toggle a paragraph: current one → play/pause in place; another → play it
  // from its start. One TalkBack double-tap = ONE plain click now (the shadow
  // element is not focusable by the platform, so the old focusin→pause half of
  // the gesture — and the consume-the-pause dance it forced — no longer exists).
  //
  // ANCHOR focus on the activated paragraph's shadow (round 9): the injected
  // tap's pointerdown lands on the non-focusable real paragraph, which the
  // browser answers by BLURRING the focused shadow to <body>. On pause the
  // re-anchor-on-pause effect masked that; on RESUME nothing did — a11y focus
  // fell to the page root and TalkBack restarted navigation from the top
  // (owner round-9 report). Re-anchoring here, at the activation itself, is
  // symmetric for every branch (pause / resume / play-another) and a no-op
  // when focus is already on the shadow (focus() on the focused element fires
  // no event).
  const toggleParagraphRef = useRef<(seg: number) => void>(() => {});
  toggleParagraphRef.current = (seg) => {
    if (passageOwnsTrack(currentTrack?.groupId, snippet.id) && activeSegment === seg) {
      // Same paragraph → pause/resume in place (focus doesn't move, so no
      // re-announce, no lead-in). Cancel any pending lead-in the user is overriding.
      clearLeadIn();
      toggle();
      focusParagraph(seg);
    } else {
      // A DIFFERENT paragraph → play it from its start with the SR lead-in beat, so
      // TalkBack announces the paragraph before the narration talks over it.
      startWithLeadIn(seg);
    }
  };
  const onActivate = useCallback((seg: number) => toggleParagraphRef.current(seg), []);

  // Click routing: pointer → sentence seek; AT (no recent pointerdown — a
  // TalkBack double-tap's synthesized click) → the same toggle as Enter/Space.
  const pressRef = useRef<(seg: number, e: MouseEvent) => void>(() => {});
  pressRef.current = (seg, e) => {
    if (isRealPointer(lastPointerRef.current, performance.now())) tapRef.current(seg, e);
    else toggleParagraphRef.current(seg);
  };
  const onPress = useCallback((seg: number, e: MouseEvent) => pressRef.current(seg, e), []);

  // ----- SR event-shape probe (TEMPORARY diagnostics, device round) --------
  // The on-device TalkBack pass showed the focus-provenance heuristic failing:
  // double-tap ran the pointer sentence-seek path ("touch pointer down
  // captured somehow") and labels never went terse (DOM focus may not track
  // TalkBack navigation at all). We can't see TalkBack's synthesized event
  // shapes from here — log them through the telemetry seam and read them back
  // with /sentry-logs (the scrubber Step-A/B workflow). trackEvent no-ops in
  // test builds, so this is inert in CI. Remove after the routing fix lands.
  useEffect(() => {
    const root = bodyRef.current;
    if (!root) return;
    let lastDown: { t: number; x: number; y: number } | null = null;
    const segOf = (n: EventTarget | null) => {
      const el = n instanceof HTMLElement ? n : null;
      const para = (el?.closest?.('[data-testid^="seg-"]') ?? null) as HTMLElement | null;
      const sent = (el?.closest?.("[data-sentence]") ?? null) as HTMLElement | null;
      return {
        seg: para?.dataset.testid ? Number(para.dataset.testid.slice(4)) : -1,
        sentence: sent?.dataset.sentence != null ? Number(sent.dataset.sentence) : -1,
        para,
      };
    };
    // Identify what a focus event landed on — round-9 heard TalkBack announce
    // something unexpected ("color and font") on the first post-scrub focus,
    // and the seg-scoped fields can't name a non-paragraph target. Tag + testid
    // + a text head make the mystery node legible in the logs.
    const idOf = (n: EventTarget | null) => {
      const el = n instanceof HTMLElement ? n : null;
      if (!el) return "?";
      const tid = el.dataset?.testid ? `#${el.dataset.testid}` : "";
      const cls = typeof el.className === "string" && el.className ? `.${el.className.split(/\s+/)[0]}` : "";
      const txt = (el.getAttribute?.("aria-label") || el.textContent || "").trim().slice(0, 40);
      return `${el.tagName.toLowerCase()}${tid}${cls} "${txt}"`;
    };
    const logFocus = (e: Event) => {
      trackEvent("sr.probe", {
        t: e.type,
        target: idOf(e.target),
        active: idOf(document.activeElement),
        playing: String(passageOwnsTrack(currentTrackRef.current?.groupId, snippet.id) && !!isPlayingRef.current),
      });
    };
    const log = (e: Event) => {
      const { seg, sentence, para } = segOf(e.target);
      if (seg < 0) return; // paragraph-area events only
      const pe = e as PointerEvent;
      const now = performance.now();
      const hasXY = typeof pe.clientX === "number" && (pe.clientX !== 0 || pe.clientY !== 0);
      const r = para?.getBoundingClientRect();
      if (e.type === "pointerdown" && hasXY) lastDown = { t: now, x: pe.clientX, y: pe.clientY };
      const ae = document.activeElement as HTMLElement | null;
      trackEvent("sr.probe", {
        t: e.type,
        seg,
        sentence,
        pointerType: pe.pointerType ?? "n/a",
        trusted: String(e.isTrusted),
        detail: (e as UIEvent).detail ?? -1,
        x: hasXY ? Math.round(pe.clientX) : -1,
        y: hasXY ? Math.round(pe.clientY) : -1,
        // Distance from the paragraph's center — TalkBack synthesized events
        // historically land at the a11y-focused node's exact center.
        cdx: hasXY && r ? Math.round(pe.clientX - (r.left + r.width / 2)) : -999,
        cdy: hasXY && r ? Math.round(pe.clientY - (r.top + r.height / 2)) : -999,
        sinceDownMs: lastDown ? Math.round(now - lastDown.t) : -1,
        activeSeg: ae?.dataset?.testid?.startsWith("seg-sr-")
          ? Number(ae.dataset.testid.slice(7))
          : ae?.dataset?.testid?.startsWith("seg-")
            ? Number(ae.dataset.testid.slice(4))
            : -1,
        playing: String(passageOwnsTrack(currentTrackRef.current?.groupId, snippet.id) && !!isPlayingRef.current),
      });
    };
    const types = ["pointerdown", "pointerup", "click"];
    types.forEach((ty) => root.addEventListener(ty, log, true));
    // Focus events DOCUMENT-wide with target identity: the round-9 mystery
    // announcement's target may live outside the prose subtree entirely.
    const focusTypes = ["focusin", "focusout"];
    focusTypes.forEach((ty) => document.addEventListener(ty, logFocus, true));
    return () => {
      types.forEach((ty) => root.removeEventListener(ty, log, true));
      focusTypes.forEach((ty) => document.removeEventListener(ty, logFocus, true));
    };
  }, [snippet.id]);

  // (Pause-on-focus is OUT — verified twice now. Round 9 briefly reinstated it
  // on a misread: the "swipe focusin" events in the probe were our own
  // activation anchors (every one coincides with a click on the destination
  // paragraph). TalkBack swipes produce ZERO DOM events; the only focus signal
  // is the one we create. Announcements ride over DUCKED TTS, with the
  // inter-paragraph hold as the quiet beat — the platform's boundary.)

  // AT-tap ROUTING by VISIBLE-CENTER (device round 10, superseding the round-8
  // containment rescue): TalkBack activates its focused node by injecting a
  // touch tap at that node's VIEWPORT-CLIPPED center — the probe shows every
  // genuine tap within ~1px of it. So the tap's coordinates identify the
  // intended PARAGRAPH: find the shadow whose visible-center matches the click
  // point (slack for the follow-scroll moving rects between TalkBack's
  // snapshot and our handler) and toggle it — regardless of what element the
  // point physically hit (prose, the docked player, the masthead). When NO
  // shadow matches, the tap was aimed at a hidden/off-viewport paragraph and
  // clamped somewhere arbitrary (round-10 report: it landed inside the PLAYING
  // paragraph and toggled it) — suppress it entirely when it would hit the
  // reading surface or the pointer-only overlays; doing nothing beats acting
  // on the wrong paragraph. Real-pointer clicks and coordinate-less synthetic
  // clicks (Orca's el.click()) are untouched.
  useEffect(() => {
    const CENTER_SLACK_PX = 40;
    const onDocClick = (e: globalThis.MouseEvent) => {
      const root = bodyRef.current;
      if (!root) return;
      const t = e.target as HTMLElement | null;
      if (!t?.closest) return;
      if (isRealPointer(lastPointerRef.current, performance.now())) return;
      // A real interactive control (Listen/Pause, back, tabs, menus…) is a
      // LEGITIMATE AT activation target — TalkBack ACTION_CLICKs it with the
      // same sub-25ms shape. Never intercept those; only pointer-only controls
      // (tabindex=-1, e.g. the docked player's) stay eligible for routing.
      const interactive = t.closest('button, a[href], [role="button"], [role="menuitem"], input, select, textarea');
      if (interactive && interactive.getAttribute("tabindex") !== "-1") return;
      const { clientX: x, clientY: y } = e;
      if (!x && !y) return; // keyboard-synthesized click, no coordinates to route by
      const vh = window.innerHeight;
      let best: { seg: number; d: number } | null = null;
      for (const el of root.querySelectorAll<HTMLElement>('[data-testid^="seg-sr-"]')) {
        const r = el.getBoundingClientRect();
        const top = Math.max(r.top, 0);
        const bottom = Math.min(r.bottom, vh);
        if (bottom <= top) continue; // fully off-viewport — TalkBack can't center-tap it
        const cy = (top + bottom) / 2;
        const cx = (r.left + r.right) / 2;
        const d = Math.hypot(cx - x, cy - y);
        if (d <= CENTER_SLACK_PX && (!best || d < best.d)) {
          best = { seg: Number(el.dataset.testid!.slice("seg-sr-".length)), d };
        }
      }
      if (best) {
        e.preventDefault();
        e.stopPropagation();
        trackEvent("sr.probe", { t: "rescue", seg: best.seg, d: Math.round(best.d), x: Math.round(x), y: Math.round(y) });
        toggleParagraphRef.current(best.seg);
        return;
      }
      // No visible-center match: a misdirected (clamped) AT tap. Suppress it on
      // the reading surface + the pointer-only overlays so it can't toggle the
      // wrong paragraph or trip a player control; leave real buttons (Listen,
      // Refine, menus…) alone — TalkBack activates those with the same shape.
      if (t.closest('[data-testid^="seg-"], [data-testid="mini-player"], .masthead')) {
        e.preventDefault();
        e.stopPropagation();
        trackEvent("sr.probe", { t: "rescue_miss", x: Math.round(x), y: Math.round(y) });
      }
    };
    document.addEventListener("click", onDocClick, true);
    return () => document.removeEventListener("click", onDocClick, true);
  }, []);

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

  // The playback machine reads the live player/alignment state via these refs — updated
  // every render, so the REQUEST snapshot AND the machine's 120ms TICK loop both see
  // current values, and weights/alignment upgrade as alignment lands (a deferred jump
  // lands on the REAL aligned start, not the estimate captured at tap).
  const seekStateRef = useRef({ duration: state.duration, durationFinal: state.durationFinal, cached: state.cached, buffered: state.buffered, activeSegment });
  seekStateRef.current = { duration: state.duration, durationFinal: state.durationFinal, cached: state.cached, buffered: state.buffered, activeSegment };
  const weightsRef = useRef(weightsBySegment);
  weightsRef.current = weightsBySegment;

  // Effects the machine drives (it touches nothing itself). Rebuilt each render so they
  // close over the latest player methods/state; the actor holds STABLE wrappers (in the
  // mount effect) that delegate here, so the actor is created once.
  const engRef = useRef<PlaybackEffects>(null as unknown as PlaybackEffects);
  engRef.current = {
    switchTrack: (seg, same) => {
      if (same) return; // already the active clip — don't rebuild it (e.g. a forward scrub)
      // Switch tracks; goTo/playQueue force isPlaying — the machine's fadeDownPause runs
      // AFTER (acquiring entry order: switchTrack then fadeDownPause), so the rebuilt clip
      // doesn't play from its start through the wait.
      if (currentTrack?.groupId === snippet.id) goTo(seg);
      else if (tracks.length) playQueue(tracks, seg);
    },
    fadeDownPause: () => {
      fade(0, 500); // ease the sound down (buffering continues while paused)
      pause();
    },
    setBufferGoalTo: (s) => setBufferGoal(s),
    resetBufferGoal: () => setBufferGoal(0),
    rebuild: (seg, sentence) => {
      breadcrumb("audio", "seek.recover_rebuild", { seg, sentence });
      rebuildCurrent();
    },
    land: (p) => {
      const clip = segments[p.seg]?.audioVersion;
      const s = seekStateRef.current;
      if (p.resume) fade(0, 0); // mute THROUGH the seek (deferred paused, or a scrub faded)
      seek(p.seekTo);
      // Respect the click: pin the highlight to the tapped sentence until the estimate
      // catches up — UNLESS we capped short (playback genuinely starts earlier).
      if (!p.capped) setPostSeekHold({ seg: p.seg, sentence: p.sentence });
      // A deferred land logs the resolve/timeout (an immediate tap only logged seek.tap).
      if (!p.immediate) {
        const common = { seg: p.seg, sentence: p.sentence, target: p.target, duration: s.duration, buffered: s.buffered, cached: s.cached };
        const info = seekInfo({ ...common, clip }) + (p.estimated ? " est=1" : "") + (p.capped ? " capped=1" : "");
        trackEvent(p.reason === "timeout" ? "seek.timeout" : "seek.resolved", { info, ...common, estimated: p.estimated, capped: p.capped, clip: clip ?? null });
        // The audio-certainty gate CLEARED: a deferred non-zero jump landed on a REAL
        // (non-estimated, uncapped) aligned start — playback was allowed to begin there.
        if (p.reason !== "timeout" && !p.estimated && !p.capped && p.sentence > 0) {
          trackEvent("audio.certain", { seg: p.seg, sentence: p.sentence, target: p.target });
        }
        if (p.reason === "timeout") {
          captureError(new Error("sentence_seek.timeout"), { context: "sentence-seek", seg: p.seg, sentence: p.sentence, target: p.target });
        }
      }
      // Resume + fade in only once the playhead LANDS (no pre-seek blip). A tap (resume
      // false) keeps playing through the seek.
      if (p.resume) {
        resumePlayback();
        fadeInAfterSeek(1, p.immediate ? 200 : 350, (actual) =>
          logSeek({ kind: p.reason === "timeout" ? "timeout" : "resolved", clip, seg: p.seg, sentence: p.sentence, target: p.target, actual, duration: s.duration })
        );
      }
    },
  };

  // Create the actor ONCE (in the mount effect, no render side-effects), mirror its pending
  // state into React (drives the override highlight + engagedSegments + the "rendering"
  // MiniPlayer state), and run the ~120ms TICK loop while acquiring — the machine has no
  // real timers; it reasons over the snapshots we feed it. The actor's eng delegates to the
  // latest engRef closures. REQUEST is recoverable from every state, so a stuck player
  // always cleanly restarts (#130).
  const playbackRef = useRef<Actor<typeof playbackMachine> | null>(null);
  useEffect(() => {
    const actor = createActor(playbackMachine, {
      input: {
        eng: {
          switchTrack: (s, c) => engRef.current.switchTrack(s, c),
          fadeDownPause: () => engRef.current.fadeDownPause(),
          setBufferGoalTo: (s) => engRef.current.setBufferGoalTo(s),
          resetBufferGoal: () => engRef.current.resetBufferGoal(),
          rebuild: (s, n) => engRef.current.rebuild(s, n),
          land: (p) => engRef.current.land(p),
        },
      },
    });
    playbackRef.current = actor;
    let tick: ReturnType<typeof setInterval> | null = null;
    let lastKey = ""; // only re-render React on a CHANGE of pending target (not every TICK)
    const stopTick = () => {
      if (tick) {
        clearInterval(tick);
        tick = null;
      }
    };
    const sub = actor.subscribe((snap) => {
      const t = snap.context.t;
      const acquiring = snap.value === "acquiring";
      const key = acquiring && t ? `${t.seg}:${t.sentence}` : "";
      if (key !== lastKey) {
        lastKey = key;
        setPendingSeek(key && t ? { seg: t.seg, sentence: t.sentence } : null);
      }
      if (acquiring && !tick) {
        tick = setInterval(() => {
          const cur = actor.getSnapshot();
          const ct = cur.context.t;
          if (cur.value !== "acquiring" || !ct) return;
          actor.send({ type: "TICK", snapshot: buildSnapshot(ct.seg, ct.sentence) });
        }, 120);
      } else if (!acquiring) {
        stopTick();
      }
    });
    actor.start();
    return () => {
      sub.unsubscribe();
      stopTick();
      actor.stop();
      playbackRef.current = null;
    };
  }, []);

  // ----- Refine actions ----------------------------------------------------

  async function runRefine() {
    if (!requireAccess("refine")) return; // free tier → paywall, no refine
    // A refinement makes the current passage's audio queue obsolete — stop + dismiss
    // the player and forget the resume point so nothing resumes at a stale position.
    resetPlaybackForContentChange();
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
          await contentRefresh();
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
    // Reverting swaps the passage's content back to the original — stop + dismiss the
    // player and drop the resume point so it doesn't relaunch at a refined-text spot.
    resetPlaybackForContentChange();
    try {
      const res = await apiFetch(`/api/snippets/${snippet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refined_markdown: null }),
      });
      if (!res.ok) throw new Error("revert failed");
      await contentRefresh();
    } catch {
      setRefineError("Couldn't revert. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    setBusy(true);
    await apiFetch(`/api/snippets/${snippet.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "archived" }),
    });
    trackEvent("content.archived", { kind: "snippet" });
    notifySnippetRemoved(snippet.id); // drop it from the still-mounted home list (overlay)
    exit();
  }

  async function remove() {
    const ok = await confirm({
      title: "Delete this passage?",
      message: "This permanently removes it from your collection and can't be undone.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setBusy(true);
    await apiFetch(`/api/snippets/${snippet.id}`, { method: "DELETE" });
    trackEvent("content.deleted", { kind: "snippet" });
    notifySnippetRemoved(snippet.id); // drop it from the still-mounted home list (overlay)
    exit();
  }

  // Inbox variant (a materialized share copy, archival_status 'inbox'): Save
  // moves it into the Collection and the screen re-renders as a normal
  // Collection passage; Dismiss (confirm-gated) discards the copy and leaves.
  async function saveToCollection() {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/inbox/action`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "snippet", id: snippet.id, action: "save" }),
      });
      if (res.ok) {
        trackEvent("share.accepted");
        notifySnippetRemoved(snippet.id); // drop it from the still-mounted Inbox list
        await contentRefresh(); // now archival_status 'active' → normal actions
      }
    } finally {
      setBusy(false);
    }
  }

  async function dismissFromInbox() {
    const ok = await confirm({
      title: "Dismiss this share?",
      message: "It will be removed from your inbox. The sender isn't affected.",
      confirmLabel: "Dismiss",
    });
    if (!ok) return;
    setBusy(true);
    await apiFetch(`/api/inbox/action`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "snippet", id: snippet.id, action: "dismiss" }),
    });
    trackEvent("share.rejected");
    notifySnippetRemoved(snippet.id);
    exit();
  }

  // Archived variant: "To Collection" restores to the top of the active list
  // (the PATCH route's unarchive path handles the position) and the screen
  // re-renders as a normal Collection passage.
  async function toCollection() {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/snippets/${snippet.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archival_status: "active" }),
      });
      if (res.ok) await contentRefresh();
    } finally {
      setBusy(false);
    }
  }

  // `reader-prose` opts this passage body into the on-device font-size preference
  // (Settings → Display → Text size). It scales font-size via `--reader-font-size`;
  // the editor preview keeps the plain `.prose` size. Covers both render branches.
  const proseClass = "prose reader-prose";

  // The reading paragraphs. Each is a MEMOIZED child (ReadingParagraph) keyed on its
  // html + active flag, so:
  //  • the ~4Hz timeupdate re-renders never re-commit the dangerouslySetInnerHTML
  //    (which would recreate the sentence spans and wipe the imperative highlight —
  //    the flicker), and
  //  • while a refine STREAMS, appending a newly-completed paragraph leaves every
  //    already-rendered paragraph referentially untouched (its html is unchanged), so
  //    React bails and the playing paragraph's highlight survives — no per-paragraph
  //    flicker as the list grows.
  const readingList = useMemo(
    () => (
      // aria-live=off (also on the cold-route branch below): the karaoke
      // highlight mutates sentence spans every few seconds; without this,
      // screen readers ECHO each highlighted sentence OVER the narration
      // (screen-reader-validation.md, finding 3). The text stays fully
      // readable by SR navigation — only auto-announced churn is suppressed.
      // (Pointer provenance for click routing is recorded by a document-level
      // pointerdown listener — see the SR block above.)
      <div
        data-testid="snippet-rendered"
        className={proseClass}
        aria-live="off"
      >
        {segments.map((seg, i) => (
          <ReadingParagraph
            key={i}
            index={i}
            total={segments.length}
            html={wrapped?.[i]?.html ?? seg.html}
            active={activeSegment === i}
            tier={i === labelFreeze ? labelTier(announceCount) : labelTier(announceCount + 1)}
            onPress={onPress}
            onActivate={onActivate}
          />
        ))}
      </div>
    ),
    [segments, wrapped, activeSegment, onPress, onActivate, announceCount, labelFreeze, proseClass]
  );

  const isThisPlaying =
    currentTrack?.groupId === snippet.id && state.isPlaying;

  // Re-anchor on pause (SR wayfinding): whenever playback stops, put focus on
  // the shadow of the paragraph the audio is at — the pause is silent, so the
  // platform speaks its "{i} of {n}" label for free ("paused at 14 of 27").
  // Unconditional per the spec (pause from the button/media-session included).
  const srWasPlayingRef = useRef(false);
  useEffect(() => {
    if (srWasPlayingRef.current && !isThisPlaying) {
      if (activeSegment != null) focusParagraph(activeSegment);
    }
    srWasPlayingRef.current = isThisPlaying;
  }, [isThisPlaying, activeSegment, focusParagraph]);

  // SR cursor-follow (owner, round-4): while playing, if focus is on a shadow
  // (we put it there on play), keep it on the PLAYING paragraph's shadow across
  // gapless auto-advance — swipe-right is then always "next of what I hear".
  // The terse label ("32 of 57") is announced into the inter-paragraph hold at
  // each boundary and doubles as a progress tick. Never steals focus from
  // buttons/inputs: it only follows when focus is already on a shadow.
  useEffect(() => {
    if (!isThisPlaying || activeSegment == null) return;
    const ae = document.activeElement as HTMLElement | null;
    const tid = ae?.dataset?.testid;
    if (!tid?.startsWith("seg-sr-") || tid === `seg-sr-${activeSegment}`) return;
    focusParagraph(activeSegment);
  }, [activeSegment, isThisPlaying, focusParagraph]);

  // "{n} min listen" unstarted → "{x}/{n} min listen" once playback has advanced.
  // `lastMark` is kept live by recordMark, so this climbs as you listen.
  const listen = formatListen(listenProgress(snippet.body_markdown, lastMark));

  return (
    <>
      {/* aria-hidden title/meta/source: the dialog name ("Passage: {title}")
          already announced the title, so the SR swipe order goes straight from
          the back button to the play button — nothing re-read, nothing obvious
          (docs/screen-reader-experience.md). Visuals unchanged. */}
      <h1 className="read-title" aria-hidden="true">{title}</h1>
      <div className="read-meta" aria-hidden="true">
        <Clock />
        <span data-testid="read-listen">{listen}</span>
        {snippet.shared_by_name && (
          <>
            <span className="dot" />
            <span data-testid="passage-shared-by">from {firstName(snippet.shared_by_name)}</span>
          </>
        )}
        {offline.available && (
          <>
            <span className="dot" />
            <button
              type="button"
              onClick={removeOffline}
              data-testid="offline-available"
              aria-label="Saved offline — tap to remove"
              title="Saved offline — tap to remove"
              tabIndex={-1}
              style={{ color: "var(--accent)" }}
            >
              available offline
            </button>
          </>
        )}
        {snippet.refined_markdown && (
          <>
            <span className="dot" />
            <span style={{ color: "var(--accent)" }}>refined for reading</span>
          </>
        )}
      </div>
      {snippet.source_url && (
        <p aria-hidden="true" style={{ marginTop: -12, marginBottom: 16, fontSize: 12, color: "var(--muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          Source: {snippet.source_url}
        </p>
      )}

      {/* Primary actions: bronze Listen/Continue + ghost Refine. When a resume
          point exists, a restart-from-top icon sits to the LEFT of the row. */}
      <div className="read-actions">
        {canResume && (
          <button
            type="button"
            onClick={restartFromTop}
            data-testid="snippet-restart"
            aria-label="Start from the beginning"
            title="Start from the beginning"
            className="icon-btn"
          >
            <Restore />
          </button>
        )}
        <button
          type="button"
          onClick={isThisPlaying ? toggle : canResume ? continuePlayback : play}
          data-testid="snippet-play"
          // No aria-label: the visible text (Listen / Continue / Pause) IS the
          // accessible name — one word at the screen-reader handoff (gap 1),
          // and label-in-name for voice control.
          className="btn btn-brass btn-lg"
        >
          {isThisPlaying ? <Pause /> : <Play />}
          {isThisPlaying ? "Pause" : canResume ? "Continue" : "Listen"}
        </button>
        {isInbox ? (
          // Inbox: Save replaces Refine (the copy is read-only until it's yours).
          // A child of a RECEIVED LIST has no per-row share to accept — the whole
          // list Saves/Dismisses from its Inbox card, so no button here.
          inList ? null : (
          <button
            type="button"
            onClick={saveToCollection}
            disabled={busy}
            data-testid="snippet-save"
            aria-label="Save to collection"
            className="btn btn-ghost btn-lg"
          >
            <Plus /> Save
          </button>
          )
        ) : isArchived ? (
          // Archived: To Collection replaces Refine (restore-to-top).
          <button
            type="button"
            onClick={toCollection}
            disabled={busy}
            data-testid="snippet-to-collection"
            aria-label="Move to collection"
            className="btn btn-ghost btn-lg"
          >
            <Restore /> To Collection
          </button>
        ) : (
          !refining &&
          phase !== "panel" &&
          !downloading && (
            <button
              type="button"
              onClick={() =>
                void (async () => {
                  if (!(await confirmBustIfDownloaded("refine"))) return;
                  setIterate(false);
                  setRefineError(null);
                  setPhase("panel");
                })()
              }
              data-testid="snippet-refine"
              aria-label="Refine for listening"
              className="btn btn-ghost btn-lg"
            >
              <Sparkle /> Refine
            </button>
          )
        )}
      </div>

      {/* Secondary actions. The variants differ ONLY here + the ghost button
          above (owner's spec): inbox = the trash icon is Dismiss and nothing
          else (no Share/Edit/Download/Archive on a copy you haven't saved);
          archived = no Archive icon (it's already archived — Restore lives on
          the To Collection button); active = the full download / edit / share /
          archive / list / delete row; IN A LIST = the list button flips to
          Remove-from-list and Archive/Delete disappear (items inside a list
          have no individual lifecycle — the list cascades it). Download sits
          LEFT of Edit and disappears once available offline; downloading and
          refining are mutually exclusive. space-between spreads the icons
          across the row (they used to bunch left). */}
      <div data-testid="read-icon-row" style={{ display: "flex", gap: 2, marginBottom: 4, justifyContent: "space-between" }}>
        {!isInbox && !offline.available && !downloading && !refining && phase !== "panel" && (
          <button
            type="button"
            onClick={offline.start}
            data-testid="snippet-download"
            aria-label="Download for offline listening"
            title="Download for offline"
            className="icon-btn"
          >
            <Download />
          </button>
        )}
        {!isInbox && (
          <Link
            href={`/passages/${snippet.id}/edit`}
            onClick={(e) => {
              if (!offline.available) return; // normal navigation
              e.preventDefault();
              void (async () => {
                if (await confirmBustIfDownloaded("edit")) {
                  router.push(`/passages/${snippet.id}/edit`);
                }
              })();
            }}
            data-testid="snippet-edit-button"
            aria-label="Edit passage"
            title="Edit"
            className="icon-btn"
          >
            <Pencil />
          </Link>
        )}
        {!isInbox && (
          <button
            type="button"
            onClick={() => openShare({ type: "snippet", id: snippet.id, title })}
            data-testid="snippet-share"
            aria-label="Share passage"
            title="Share"
            className="icon-btn"
          >
            <Share />
          </button>
        )}
        {!isInbox && !isArchived && !inList && (
          <button
            type="button"
            onClick={archive}
            disabled={busy}
            data-testid="snippet-archive"
            aria-label="Archive passage"
            title="Archive"
            className="icon-btn"
          >
            <ArchiveDown />
          </button>
        )}
        {!isInbox && (
          <button
            type="button"
            onClick={() => {
              if (inList) {
                void (async () => {
                  await apiFetch(`/api/lists/${listId}/entries?type=passage&id=${snippet.id}`, {
                    method: "DELETE",
                  });
                  trackEvent("list.item_removed", { kind: "passage" });
                  setListId(null);
                  // Drop the row from the mounted list screen underneath, and let
                  // the (unmounted here, mounted on home) providers refetch the
                  // released row when the user backs out.
                  notifySnippetRemoved(snippet.id);
                  notifyCollectionChanged();
                })();
              } else {
                openListPicker({
                  kind: "passage",
                  id: snippet.id,
                  onAdded: (lid) => {
                    setListId(lid);
                    // The row left the Collection for the list — the home list
                    // underneath the overlay drops it.
                    notifySnippetRemoved(snippet.id);
                  },
                });
              }
            }}
            disabled={busy}
            data-testid="snippet-list-button"
            aria-label={inList ? "Remove from list" : "Add to list"}
            title={inList ? "Remove from list" : "Add to list"}
            className="icon-btn"
          >
            {inList ? <MinusCircle /> : <PlusCircle />}
          </button>
        )}
        {!inList && (
          <button
            type="button"
            onClick={isInbox ? dismissFromInbox : remove}
            disabled={busy}
            data-testid="snippet-delete"
            aria-label={isInbox ? "Dismiss passage" : "Delete passage"}
            title={isInbox ? "Dismiss" : "Delete"}
            className="icon-btn"
            style={{ color: "var(--danger)" }}
          >
            <Trash />
          </button>
        )}
      </div>

      {/* Download progress — mirrors the refine streaming header. */}
      {downloading && (
        <div className="label" data-testid="offline-downloading" style={{ marginTop: 6 }}>
          Downloading — {Math.round(offline.progress * 100)}%
        </div>
      )}
      {offline.status === "error" && (
        <div role="alert" style={{ marginTop: 6, display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 13, color: "var(--danger)" }}>Couldn’t download for offline.</span>
          <button
            type="button"
            onClick={offline.start}
            data-testid="offline-retry"
            style={{ fontSize: 13, color: "var(--accent)" }}
          >
            Retry
          </button>
        </div>
      )}

      {/* Refined-active banner: instant lossless revert + iterate. */}
      {snippet.refined_markdown && phase === "idle" && (
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginTop: 8 }}>
          <button
            type="button"
            onClick={() =>
              void (async () => {
                if (!(await confirmBustIfDownloaded("refine"))) return;
                setIterate(true);
                setRefineError(null);
                setPhase("panel");
              })()
            }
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
            aria-label="Refine instructions (optional)"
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
              ? `Refining… ${segments.length} paragraph${segments.length === 1 ? "" : "s"} ready — tap to listen`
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

      {refineError && <p role="alert" style={{ marginTop: 8, fontSize: 14, color: "var(--danger)" }}>{refineError}</p>}

      <div className="rule-flourish" aria-hidden="true">◦</div>

      {/* "Not ready" indicator: while a tapped sentence is being prepared, the
          highlight is already pinned there (override) and the sound has eased
          down — this just says so, instead of leaving the wait unexplained. */}
      {/* Visual only — the ONE spoken loading state ("rendering"/"fetching",
          2s-throttled) lives in PlayerStateAnnouncer; a second live region here
          would double-announce it. */}
      {pendingSeek && (
        <div
          data-testid="seek-rendering"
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

      {/* Body: ONE reading path. A live refine streams its completed paragraphs into
          the SAME standard reader (sentence spans, highlight, scrubber, tap-to-seek)
          via `segments`/`tracks` derived from the streamed text; a saved passage uses
          the server-derived props. No parallel preview renderer. */}
      <div ref={bodyRef}>
        {segments.length ? (
          readingList
        ) : (
          <div
            data-testid="snippet-rendered"
            className={proseClass}
            aria-live="off"
            // Same rule as ParagraphBody: the SR never reads passage content.
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        )}
      </div>
    </>
  );
}
