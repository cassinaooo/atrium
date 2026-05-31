"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import type { Snippet } from "@/lib/snippets-db";
import { SnippetTypeBadge } from "./SnippetCard";
import { usePlayer } from "@/context/PlayerProvider";
import { snippetAudioUrl } from "@/lib/snippet-audio";

type Mode = "rendered" | "markdown" | "html";

// `renderedHtml` is produced and sanitized on the server (renderMarkdownToSafeHtml).
// raw_html is shown ONLY as escaped text, never injected into the DOM.
export default function SnippetView({
  snippet,
  renderedHtml,
  audioVersion,
}: {
  snippet: Snippet;
  renderedHtml: string;
  // Content hash of the spoken text — used as the audio URL's cache-busting
  // token so the browser caches the clip until the snippet's content changes.
  audioVersion: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("rendered");
  const [busy, setBusy] = useState(false);

  // Playback is owned by the global PlayerProvider (a single shared <audio> + the
  // persistent MiniPlayer that survives tab navigation). Play just enqueues this
  // snippet as a one-item queue. The audio URL is content-addressed (?v=<spoken-
  // text hash>) so the browser caches the clip (instant replay) and edits bust it;
  // server-side it's a Supabase cache hit or a Gemini stream on first generation.
  const { playSnippet } = usePlayer();

  function play() {
    playSnippet({
      id: snippet.id,
      title: snippet.title || "Untitled snippet",
      url: snippetAudioUrl(snippet.id, audioVersion),
    });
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

  const MODES: { key: Mode; label: string }[] = [
    { key: "rendered", label: "Rendered" },
    { key: "markdown", label: "Markdown" },
    { key: "html", label: "Raw HTML" },
  ];

  return (
    <div className="flex-1 max-w-2xl w-full mx-auto p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1">
            <SnippetTypeBadge />
          </div>
          <h1 className="text-xl font-bold leading-snug text-gray-900 break-words">
            {snippet.title || "Untitled snippet"}
          </h1>
          {snippet.source_url && (
            <p className="mt-1 truncate text-xs text-gray-400">
              Source: {snippet.source_url}
            </p>
          )}
        </div>
        <Link
          href={`/snippets/${snippet.id}/edit`}
          data-testid="snippet-edit-button"
          aria-label="Edit snippet"
          className="flex-shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          ✏️ Edit
        </Link>
      </div>

      {/* Listen — hand off to the global player (controls live in the MiniPlayer) */}
      <div className="mt-4">
        <button
          type="button"
          onClick={play}
          data-testid="snippet-play"
          aria-label="Play snippet audio"
          className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
        >
          🔊 Play
        </button>
      </div>

      {/* Rendered / Markdown / Raw HTML toggle */}
      <div className="mt-4 inline-flex rounded-lg border border-gray-200 bg-gray-50 p-0.5 text-xs">
        {MODES.map((m) => (
          <button
            key={m.key}
            type="button"
            data-testid={`view-${m.key}`}
            onClick={() => setMode(m.key)}
            className={`rounded-md px-3 py-1 font-medium transition-colors ${
              mode === m.key ? "bg-white text-gray-900 shadow-sm" : "text-gray-500"
            }`}
          >
            {m.label}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {mode === "rendered" && (
          <div
            data-testid="snippet-rendered"
            className="prose prose-sm max-w-none text-gray-800 [&_a]:text-blue-600 [&_blockquote]:border-l-4 [&_blockquote]:border-gray-200 [&_blockquote]:pl-3 [&_blockquote]:text-gray-500 [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-semibold [&_li]:ml-5 [&_li]:list-disc [&_p]:my-2"
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        )}
        {mode === "markdown" && (
          <pre
            data-testid="snippet-markdown"
            className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 font-mono text-xs text-gray-700"
          >
            {snippet.body_markdown}
          </pre>
        )}
        {mode === "html" && (
          <pre
            data-testid="snippet-html"
            className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 font-mono text-xs text-gray-700"
          >
            {snippet.raw_html ?? "No raw HTML — this snippet was saved as plain text."}
          </pre>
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
