"use client";

import { useRef } from "react";
import { useRouter } from "next/navigation";
import type { Snippet } from "@/lib/snippets-db";
import { useSnippets } from "@/context/SnippetsContext";
import { useShare } from "@/context/ShareProvider";
import { bodyPreview, countWords, listenMinutes } from "@/lib/snippet-stats";
import { formatCardDate } from "@/lib/format-date";
import { CARD_RADIUS } from "@/lib/nested-radius";
import CardThumbnail from "./CardThumbnail";
import CardActionsMenu from "./CardActionsMenu";

interface Props {
  snippet: Snippet;
}

export function SnippetTypeBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700">
      Snippet
    </span>
  );
}

export default function SnippetCard({ snippet }: Props) {
  const { removeSnippet, archiveSnippet, unarchiveSnippet, view } = useSnippets();
  const { openShare } = useShare();
  const router = useRouter();

  // Tap opens the snippet; a hold-then-drag (dnd-kit reorder) must NOT also
  // open it. Suppress the trailing click if the pointer travelled.
  const movedRef = useRef(false);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const title = snippet.title || "Untitled snippet";
  const words = countWords(snippet.body_markdown);
  const minutes = listenMinutes(words);
  const preview = bodyPreview(snippet.body_markdown, 140);

  function handleClick() {
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    router.push(`/snippets/${snippet.id}`);
  }

  return (
    <div data-testid="snippet-card" style={{ borderRadius: CARD_RADIUS }}>
      <div
        role="link"
        tabIndex={0}
        aria-label={`Open snippet: ${title}`}
        data-testid="snippet-card-link"
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            handleClick();
          }
        }}
        onPointerDown={(e) => {
          movedRef.current = false;
          downPos.current = { x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          if (!downPos.current) return;
          if (Math.hypot(e.clientX - downPos.current.x, e.clientY - downPos.current.y) > 10) {
            movedRef.current = true;
          }
        }}
        style={{
          borderRadius: CARD_RADIUS,
          boxShadow: "0 2px 4px rgba(0,0,0,0.05)",
        }}
        className="relative flex cursor-pointer items-start gap-3 border border-gray-100 bg-white p-3"
      >
        {/* Snippets have no source site — the app glyph stands in, keeping the
            row layout consistent with link cards. */}
        <CardThumbnail padding={12} />

        <div className="min-w-0 flex-1">
          {/* Title: single line, ellipsis, no wrap. pr-6 reserves room for the
              overlaid ⋯ menu so the title never runs under it. */}
          <span className="block truncate pr-6 text-sm font-medium text-gray-900">{title}</span>

          {preview && (
            <p className="mt-0.5 line-clamp-2 text-xs text-gray-500">{preview}</p>
          )}

          {/* Footer: stats (left) and timestamp (lower-right). Active view shows
              date added; archive shows date archived (updated_at). */}
          <div className="mt-1 flex items-end justify-between gap-2">
            <p className="min-w-0 truncate text-[11px] text-gray-400">
              {words} {words === 1 ? "word" : "words"} · ~{minutes} min listen
            </p>
            <span data-testid="card-date" className="flex-shrink-0 text-[11px] text-gray-400">
              {formatCardDate(view === "archived" ? snippet.updated_at : snippet.created_at)}
            </span>
          </div>
        </div>

        {/* Overflow menu — absolutely positioned in the top-right corner so it
            overlays (doesn't consume a horizontal column from the content). */}
        <div className="absolute right-1 top-1 z-10">
          <CardActionsMenu
            onShare={() => openShare({ type: "snippet", id: snippet.id, title })}
            onArchive={() =>
              view === "archived" ? unarchiveSnippet(snippet.id) : archiveSnippet(snippet.id)
            }
            onDelete={() => removeSnippet(snippet.id)}
            archiveLabel={view === "archived" ? "Restore" : "Archive"}
          />
        </div>
      </div>
    </div>
  );
}
