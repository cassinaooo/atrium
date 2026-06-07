"use client";

import { useRef } from "react";
import type { Item } from "@/lib/db";
import { useItems } from "@/context/ItemsContext";
import { useShare } from "@/context/ShareProvider";
import { formatCardDate } from "@/lib/format-date";
import { CARD_RADIUS } from "@/lib/nested-radius";
import CardThumbnail from "./CardThumbnail";
import CardActionsMenu from "./CardActionsMenu";

export function LinkTypeBadge() {
  return (
    <span className="inline-flex flex-shrink-0 items-center rounded-full bg-sky-100 px-2 py-0.5 text-[11px] font-medium text-sky-700">
      Link
    </span>
  );
}

interface Props {
  item: Item;
}

function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return ["http:", "https:"].includes(parsed.protocol) ? url : null;
  } catch {
    return null;
  }
}

export default function ItemCard({ item }: Props) {
  const { removeItem, archiveItem, unarchiveItem, view } = useItems();
  const { openShare } = useShare();

  // Tap opens the link; a hold-then-drag (dnd-kit reorder) must NOT also open
  // it. Track pointer movement and swallow the trailing click if the pointer
  // travelled — that's a reorder drag, not a tap.
  const movedRef = useRef(false);
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const itemHref = safeHref(item.url);

  function handleClick() {
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    if (itemHref) window.open(itemHref, "_blank", "noopener,noreferrer");
  }

  return (
    <div data-testid="item-card" style={{ borderRadius: CARD_RADIUS }}>
      <div
        role="link"
        tabIndex={0}
        aria-label={`Open link: ${item.title}`}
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
        className={`relative flex items-start gap-3 border border-gray-100 bg-white p-3 ${
          itemHref ? "cursor-pointer" : ""
        } ${item.is_read ? "opacity-50" : ""}`}
      >
        {/* Thumbnail: the source site's logo (favicon); app glyph on miss. */}
        <CardThumbnail src={item.favicon_url} padding={12} />

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Title: single line, ellipsis, no wrap. pr-6 reserves room for the
              overlaid ⋯ menu so the title never runs under it. */}
          <span className="block truncate pr-6 text-sm font-medium text-gray-900">
            {item.title}
          </span>

          {item.excerpt && (
            <p className="mt-0.5 line-clamp-2 text-xs text-gray-500">
              {item.excerpt}
            </p>
          )}

          {/* Footer: hostname (left) and timestamp (lower-right). Active view
              shows date added; archive shows date archived (updated_at). */}
          <div className="mt-1 flex items-end justify-between gap-2">
            <p className="min-w-0 truncate text-[11px] text-gray-400">
              {itemHref ? new URL(itemHref).hostname : ""}
            </p>
            <span data-testid="card-date" className="flex-shrink-0 text-[11px] text-gray-400">
              {formatCardDate(view === "archived" ? item.updated_at : item.created_at)}
            </span>
          </div>
        </div>

        {/* Overflow menu — absolutely positioned in the top-right corner so it
            overlays (doesn't consume a horizontal column from the content). */}
        <div className="absolute right-1 top-1 z-10">
          <CardActionsMenu
            onShare={() => openShare({ type: "link", id: item.id, title: item.title })}
            onArchive={() => (view === "archived" ? unarchiveItem(item.id) : archiveItem(item.id))}
            onDelete={() => removeItem(item.id)}
            archiveLabel={view === "archived" ? "Restore" : "Archive"}
          />
        </div>
      </div>
    </div>
  );
}
