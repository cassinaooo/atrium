"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Snippet } from "@/lib/snippets-db";
import { usePlayer } from "@/context/PlayerProvider";
import { snippetAudioUrl, segmentTracks } from "@/lib/snippet-audio";
import RefineTab from "./RefineTab";

interface Segment {
  html: string; // server-rendered + sanitized HTML for this paragraph
  audioVersion: string; // content hash of this paragraph's spoken text
}

// The snippet reading view. Always shows the RENDERED snippet — the Markdown /
// Raw HTML representations live only in the editor now. `renderedHtml` is
// produced and sanitized on the server (renderMarkdownToSafeHtml); raw_html is
// never injected.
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
  // Read = the rendered snippet (refined version when one is active);
  // Refine = the LLM TTS-prep flow (stream, preview-play, accept/revert).
  const [tab, setTab] = useState<"read" | "refine">("read");
  const title = snippet.title || "Untitled snippet";

  // Playback is owned by the global PlayerProvider (one shared <audio> + the
  // persistent MiniPlayer). Play enqueues this snippet's PARAGRAPHS as a queue
  // so you can listen piece-by-piece, with the current paragraph highlighted
  // below (current track index === highlighted paragraph).
  const { state, playQueue, playSnippet, goTo } = usePlayer();

  const tracks = segmentTracks(snippet.id, title, segments);

  // Which paragraph is playing right now (only if the active queue is THIS
  // snippet's paragraphs) — drives the highlight + auto-scroll.
  const currentTrack = state.tracks[state.currentIndex];
  const activeSegment =
    currentTrack?.groupId === snippet.id ? currentTrack.segmentIndex ?? null : null;

  // Follow playback: scroll the playing paragraph into view as it advances.
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (activeSegment == null) return;
    const el = bodyRef.current?.querySelector(`[data-testid="seg-${activeSegment}"]`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [activeSegment]);

  function play() {
    if (tracks.length) playQueue(tracks, 0);
    else
      playSnippet({
        id: snippet.id,
        title,
        url: snippetAudioUrl(snippet.id, audioVersion),
      });
  }

  // Tap a paragraph: jump within this snippet's queue, or start it there.
  function jumpToSegment(i: number) {
    if (currentTrack?.groupId === snippet.id) goTo(i);
    else if (tracks.length) playQueue(tracks, i);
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
    setBusy(true);
    await fetch(`/api/snippets/${snippet.id}`, { method: "DELETE" });
    router.push("/snippets");
    router.refresh();
  }

  const proseClass =
    "prose prose-sm max-w-none text-gray-800 [&_a]:text-blue-600 [&_blockquote]:border-l-4 [&_blockquote]:border-gray-200 [&_blockquote]:pl-3 [&_blockquote]:text-gray-500 [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:my-2";

  return (
    <div className="mx-auto w-full max-w-2xl flex-1 py-4 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))]">
      {/* Title, then a button row below it: Edit (icon-only) aligned LEFT,
          Play (icon-only) aligned RIGHT. The horizontal padding tracks the
          safe-area insets so the Play button never tucks under the iOS
          rounded corner / notch. */}
      <div className="min-w-0">
        <h1 className="text-xl font-bold leading-snug text-gray-900 break-words">
          {title}
        </h1>
        {snippet.source_url && (
          <p className="mt-1 truncate text-xs text-gray-400">Source: {snippet.source_url}</p>
        )}
      </div>
      <div className="mt-3 flex items-center justify-between">
        <Link
          href={`/snippets/${snippet.id}/edit`}
          data-testid="snippet-edit-button"
          aria-label="Edit snippet"
          title="Edit"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-gray-300 text-lg text-gray-700 hover:bg-gray-50"
        >
          ✏️
        </Link>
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

      {/* Read | Refine tabs. Read shows the rendered snippet (the refined
          version when one is active); Refine hosts the LLM TTS-prep flow. */}
      <div className="mt-4 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs">
        {(["read", "refine"] as const).map((t) => (
          <button
            key={t}
            type="button"
            data-testid={`view-tab-${t}`}
            onClick={() => setTab(t)}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${
              tab === t ? "bg-white text-gray-900 shadow-sm" : "text-gray-500"
            }`}
          >
            {t === "read" ? "Read" : "✨ Refine"}
          </button>
        ))}
      </div>

      {tab === "refine" && (
        <RefineTab
          snippetId={snippet.id}
          title={title}
          refinedActive={!!snippet.refined_markdown}
        />
      )}

      {/* Rendered snippet (the Read tab). */}
      <div ref={bodyRef} className="mt-5" hidden={tab !== "read"}>
        {segments.length ? (
          <div data-testid="snippet-rendered" className={proseClass}>
            {segments.map((seg, i) => (
              <div
                key={i}
                data-testid={`seg-${i}`}
                data-active={activeSegment === i ? "true" : undefined}
                onClick={() => jumpToSegment(i)}
                title="Tap to play from here"
                className={`-mx-2 cursor-pointer rounded-md px-2 transition-colors ${
                  activeSegment === i ? "bg-amber-100" : "hover:bg-gray-50"
                }`}
                dangerouslySetInnerHTML={{ __html: seg.html }}
              />
            ))}
          </div>
        ) : (
          <div
            data-testid="snippet-rendered"
            className={proseClass}
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        )}
      </div>

      <div className="mt-8 flex gap-2 border-t border-gray-100 pt-4">
        <button
          type="button"
          onClick={archive}
          disabled={busy}
          data-testid="snippet-archive"
          className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
        >
          📦 Archive
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={busy}
          data-testid="snippet-delete"
          className="rounded-lg border border-red-200 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50"
        >
          🗑 Delete
        </button>
      </div>
    </div>
  );
}
