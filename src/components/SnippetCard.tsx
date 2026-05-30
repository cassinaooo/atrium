"use client";

import { useState } from "react";
import Link from "next/link";
import { useDrag } from "@use-gesture/react";
import type { Snippet } from "@/lib/snippets-db";
import { useSnippets } from "@/context/SnippetsContext";
import { bodyPreview, countWords, listenMinutes } from "@/lib/snippet-stats";
import { formatCardDate } from "@/lib/format-date";

interface Props {
  snippet: Snippet;
}

// Distance (px) from rest position to trigger an action (matches ItemCard).
const THRESHOLD = 80;

export function SnippetTypeBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-medium text-violet-700">
      Snippet
    </span>
  );
}

export default function SnippetCard({ snippet }: Props) {
  const { removeSnippet, archiveSnippet, unarchiveSnippet, view } = useSnippets();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const words = countWords(snippet.body_markdown);
  const minutes = listenMinutes(words);
  const preview = bodyPreview(snippet.body_markdown, 140);

  const bind = useDrag(
    ({ movement: [mx], last, velocity: [vx] }) => {
      if (last) {
        const triggered = Math.abs(mx) > THRESHOLD || Math.abs(vx) > 0.5;
        if (triggered && mx < 0) {
          setOffsetX(-600);
          setTimeout(() => removeSnippet(snippet.id), 220);
        } else if (triggered && mx > 0) {
          setOffsetX(600);
          setTimeout(
            () => (view === "archived" ? unarchiveSnippet(snippet.id) : archiveSnippet(snippet.id)),
            220
          );
        } else {
          setOffsetX(0);
        }
        setDragging(false);
      } else {
        setOffsetX(mx);
        setDragging(true);
      }
    },
    { axis: "x", filterTaps: true }
  );

  return (
    <div className="relative overflow-hidden rounded-xl" data-testid="snippet-card">
      {/* Swipe action hint */}
      <div
        className={`absolute inset-0 flex items-center ${
          offsetX <= 0
            ? "justify-end pr-5 bg-red-500"
            : "justify-start pl-5 bg-amber-400"
        }`}
      >
        <span className="text-white text-2xl select-none" aria-hidden>
          {offsetX <= 0 ? "🗑" : view === "archived" ? "↩️" : "📦"}
        </span>
      </div>

      <div
        {...bind()}
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: dragging ? "none" : "transform 0.28s cubic-bezier(0.25,0.46,0.45,0.94)",
          touchAction: "pan-y",
          userSelect: "none",
          willChange: "transform",
        }}
        className="rounded-xl border bg-white p-4 shadow-sm"
      >
        <div className="flex items-start justify-between gap-2">
          <Link
            href={`/snippets/${snippet.id}`}
            data-testid="snippet-card-link"
            className="font-medium text-gray-900 hover:text-blue-600 line-clamp-2 leading-snug"
            draggable={false}
          >
            {snippet.title || "Untitled snippet"}
          </Link>
          <SnippetTypeBadge />
        </div>

        {preview && (
          <p className="mt-1 text-sm text-gray-500 line-clamp-3">{preview}</p>
        )}

        {/* Footer: stats (left) and timestamp (lower-right). Active view shows
            date added; archive shows date archived (updated_at). */}
        <div className="mt-2 flex items-end justify-between gap-2">
          <p className="min-w-0 truncate text-xs text-gray-400">
            {words} {words === 1 ? "word" : "words"} · ~{minutes} min listen
          </p>
          <span data-testid="card-date" className="flex-shrink-0 text-xs text-gray-400">
            {formatCardDate(view === "archived" ? snippet.updated_at : snippet.created_at)}
          </span>
        </div>
      </div>
    </div>
  );
}
