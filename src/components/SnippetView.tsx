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
  const { state, playQueue, playSnippet, goTo } = usePlayer();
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

  useSpokenScroll({
    bodyRef,
    activeSegment,
    currentTime: state.currentTime,
    duration: state.duration,
    isPlaying: state.isPlaying,
    weights: wrapped?.map((w) => w.weights) ?? [],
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

  // Tap a paragraph: jump within this snippet's queue, or start it there. The
  // body list is memoized so it survives the ~4Hz timeupdate re-renders (else
  // React re-commits the paragraph HTML and wipes the imperatively-applied
  // sentence highlight every frame — the flicker). That means its onClick must
  // be REFERENTIALLY STABLE, so route through a ref that always holds the latest
  // closure (player context callbacks aren't guaranteed stable).
  const jumpRef = useRef<(i: number) => void>(() => {});
  jumpRef.current = (i: number) => {
    if (currentTrack?.groupId === snippet.id) goTo(i);
    else if (tracks.length) playQueue(tracks, i);
  };
  const onJump = useCallback((i: number) => jumpRef.current(i), []);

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
    router.push("/snippets");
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
    router.push("/snippets");
    router.refresh();
  }

  const proseClass =
    "prose prose-sm max-w-none text-gray-800 [&_a]:text-blue-600 [&_blockquote]:border-l-4 [&_blockquote]:border-gray-200 [&_blockquote]:pl-3 [&_blockquote]:text-gray-500 [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:my-2";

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
            onClick={() => onJump(i)}
            title="Tap to play from here"
            className={`-mx-2 cursor-pointer rounded-md px-2 transition-colors ${
              activeSegment === i ? "" : "hover:bg-gray-50"
            }`}
            dangerouslySetInnerHTML={{ __html: wrapped?.[i]?.html ?? seg.html }}
          />
        ))}
      </div>
    ),
    [segments, wrapped, activeSegment, onJump, proseClass]
  );

  return (
    <div className="mx-auto w-full max-w-2xl flex-1 py-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
      <div className="min-w-0">
        <h1 className="text-xl font-bold leading-snug text-gray-900 break-words">
          {title}
        </h1>
        {snippet.source_url && (
          <p className="mt-1 truncate text-xs text-gray-400">Source: {snippet.source_url}</p>
        )}
      </div>

      {/* Quick-actions block: Edit + Refine + Archive + Share + Delete on the
          left (icon-only, circular), Play on the right. */}
      <div className="mt-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Link
            href={`/snippets/${snippet.id}/edit`}
            data-testid="snippet-edit-button"
            aria-label="Edit snippet"
            title="Edit"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-300 text-lg text-gray-700 hover:bg-gray-50"
          >
            ✏️
          </Link>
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
              title="Refine for listening"
              className="flex h-10 w-10 items-center justify-center rounded-full border border-violet-300 text-lg text-violet-700 hover:bg-violet-50"
            >
              ✨
            </button>
          )}
          <button
            type="button"
            onClick={archive}
            disabled={busy}
            data-testid="snippet-archive"
            aria-label="Archive snippet"
            title="Archive"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-300 text-lg text-gray-700 hover:bg-gray-50 disabled:opacity-50"
          >
            📦
          </button>
          <button
            type="button"
            onClick={() => openShare({ type: "snippet", id: snippet.id, title })}
            data-testid="snippet-share"
            aria-label="Share snippet"
            title="Share"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-300 text-lg text-gray-700 hover:bg-gray-50"
          >
            🔗
          </button>
          <button
            type="button"
            onClick={remove}
            disabled={busy}
            data-testid="snippet-delete"
            aria-label="Delete snippet"
            title="Delete"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-red-200 text-lg text-red-600 hover:bg-red-50 disabled:opacity-50"
          >
            🗑
          </button>
        </div>
        <button
          type="button"
          onClick={play}
          data-testid="snippet-play"
          aria-label="Play snippet audio"
          title="Play"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-blue-600 text-lg text-white hover:bg-blue-700"
        >
          ▶
        </button>
      </div>

      {/* Refined-active banner: instant lossless revert + iterate. */}
      {snippet.refined_markdown && phase === "idle" && (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-violet-200 bg-violet-50 p-2">
          <p className="text-xs text-gray-700">✨ Refined for listening</p>
          <span className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => {
                setIterate(true);
                setRefineError(null);
                setPhase("panel");
              }}
              data-testid="refine-iterate-open"
              className="rounded-lg border border-violet-300 bg-white px-3 py-1 text-xs font-medium text-violet-700 hover:bg-violet-50"
            >
              ↻ Refine further
            </button>
            <button
              type="button"
              onClick={revert}
              disabled={busy}
              data-testid="refine-revert"
              className="rounded-lg border border-gray-300 bg-white px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
            >
              Revert to original
            </button>
          </span>
        </div>
      )}

      {/* Instructions panel (fresh run or iterate). */}
      {phase === "panel" && (
        <div className="mt-3 rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-xs text-gray-500">
            {iterate
              ? "Run another pass on the current refined text, guided by new instructions."
              : "Prepare this snippet for listening: header cues, code-block summaries, repaired formatting, page chrome removed. Your words are never changed — and you can revert anytime."}
          </p>
          <textarea
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="Extra instructions (optional)… e.g. Skip the footnotes section."
            data-testid="refine-instructions"
            className="mt-2 h-16 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-violet-500"
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setPhase("idle")}
              data-testid="refine-cancel"
              className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={runRefine}
              data-testid="refine-run"
              className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700"
            >
              {iterate ? "↻ Refine further" : "✨ Refine"}
            </button>
          </div>
        </div>
      )}

      {/* Waiting card: the model reads the whole document before emitting, so
          there's a real multi-second gap before the first section. */}
      {phase === "streaming" && !streamText && (
        <div
          data-testid="refine-waiting"
          className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white p-3"
        >
          <div className="flex items-center gap-2">
            <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
            <p className="text-xs text-gray-500">
              Refining… the first sections appear once the model has read the
              whole snippet (10–20s for long ones).
            </p>
          </div>
          <button
            type="button"
            onClick={() => abortRef.current?.abort()}
            data-testid="refine-stop"
            className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Streaming progress header. */}
      {refining && streamText && (
        <div className="mt-3 flex items-center justify-between gap-2">
          <p className="text-xs text-gray-500">
            {phase === "streaming"
              ? `Refining… ${completeCount} section${completeCount === 1 ? "" : "s"} ready — tap one to listen`
              : phase === "applying"
                ? "Saving the refined version…"
                : "Refinement not saved"}
          </p>
          {phase === "streaming" && (
            <span className="flex shrink-0 items-center gap-2">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-violet-600 border-t-transparent" />
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                data-testid="refine-stop"
                className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
            </span>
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
              className="rounded-lg border border-gray-300 px-3 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {refineError && <p className="mt-2 text-sm text-red-600">{refineError}</p>}

      {/* Body: streamed refined sections while refining (same reading layout,
          tappable as they complete); otherwise the standard server-rendered
          paragraphs with the full queue/highlight interaction. */}
      <div ref={bodyRef} className="mt-5">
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
                  className={`-mx-2 rounded-md px-2 transition-colors ${
                    complete ? "cursor-pointer hover:bg-violet-50" : "opacity-60"
                  } ${activeStreamSeg === i ? "bg-amber-100" : loadingSeg === i ? "bg-violet-100" : ""}`}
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

    </div>
  );
}
