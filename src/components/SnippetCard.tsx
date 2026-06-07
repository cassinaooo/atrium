"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useDrag } from "@use-gesture/react";
import type { Snippet } from "@/lib/snippets-db";
import { useSnippets } from "@/context/SnippetsContext";
import { useShare } from "@/context/ShareProvider";
import { useLongPress } from "@/lib/use-long-press";
import { bodyPreview, countWords, listenMinutes } from "@/lib/snippet-stats";
import { formatCardDate } from "@/lib/format-date";
import { CARD_RADIUS } from "@/lib/nested-radius";
import CardThumbnail from "./CardThumbnail";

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
  const { openShare } = useShare();
  const router = useRouter();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  // True once a gesture has moved enough to be a swipe (not a tap) — used to
  // suppress the trailing click so a swipe never also opens the card.
  const movedRef = useRef(false);

  // Long-press (hold still) opens the Share sheet. consumedRef suppresses the
  // trailing click so a share-press never also opens the snippet.
  const { longPressHandlers, consumedRef } = useLongPress(() =>
    openShare({ type: "snippet", id: snippet.id, title: snippet.title || "Untitled snippet" })
  );

  const words = countWords(snippet.body_markdown);
  const minutes = listenMinutes(words);
  const preview = bodyPreview(snippet.body_markdown, 140);

  // Tap anywhere on the card opens the snippet view.
  function handleClick() {
    if (consumedRef.current) {
      consumedRef.current = false;
      return;
    }
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    router.push(`/snippets/${snippet.id}`);
  }

  const bind = useDrag(
    ({ first, movement: [mx], last, velocity: [vx] }) => {
      if (first) movedRef.current = false;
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
        if (Math.abs(mx) > 4) movedRef.current = true;
        setOffsetX(mx);
        setDragging(true);
      }
    },
    { axis: "x", filterTaps: true }
  );

  return (
    <div
      className="relative overflow-hidden"
      style={{ borderRadius: CARD_RADIUS }}
      data-testid="snippet-card"
      {...longPressHandlers}
    >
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
        role="link"
        tabIndex={0}
        aria-label={`Open snippet: ${snippet.title || "Untitled snippet"}`}
        data-testid="snippet-card-link"
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            router.push(`/snippets/${snippet.id}`);
          }
        }}
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: dragging ? "none" : "transform 0.28s cubic-bezier(0.25,0.46,0.45,0.94)",
          touchAction: "pan-y",
          userSelect: "none",
          willChange: "transform",
          borderRadius: CARD_RADIUS,
          boxShadow: "0 2px 4px rgba(0,0,0,0.05)",
        }}
        className="flex cursor-pointer gap-3 border border-gray-100 bg-white p-3"
      >
        {/* Snippets have no source site — the app glyph stands in, keeping the
            row layout consistent with link cards. */}
        <CardThumbnail padding={12} />

        <div className="min-w-0 flex-1">
          {/* Title: single line, ellipsis, no wrap. */}
          <span className="block truncate text-sm font-medium text-gray-900">
            {snippet.title || "Untitled snippet"}
          </span>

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
      </div>
    </div>
  );
}
