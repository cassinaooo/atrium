"use client";

import { useRef, useState } from "react";
import { useDrag } from "@use-gesture/react";
import type { Item } from "@/lib/db";
import { useItems } from "@/context/ItemsContext";
import { useShare } from "@/context/ShareProvider";
import { useLongPress } from "@/lib/use-long-press";
import { formatCardDate } from "@/lib/format-date";
import { CARD_RADIUS } from "@/lib/nested-radius";
import CardThumbnail from "./CardThumbnail";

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

// Distance (px) from rest position to trigger an action
const THRESHOLD = 80;

export default function ItemCard({ item }: Props) {
  const { removeItem, archiveItem, unarchiveItem, view } = useItems();
  const { openShare } = useShare();
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);
  // True once a gesture has moved enough to be a swipe (not a tap) — suppresses
  // the trailing click so a swipe never also opens the link.
  const movedRef = useRef(false);

  // Long-press (hold still) opens the Share sheet. consumedRef suppresses the
  // trailing click so a share-press never also opens the link.
  const { longPressHandlers, consumedRef } = useLongPress(() =>
    openShare({ type: "link", id: item.id, title: item.title })
  );

  const itemHref = safeHref(item.url);

  // Tap anywhere on the card opens the link in a new tab.
  function handleClick() {
    if (consumedRef.current) {
      consumedRef.current = false;
      return;
    }
    if (movedRef.current) {
      movedRef.current = false;
      return;
    }
    if (itemHref) window.open(itemHref, "_blank", "noopener,noreferrer");
  }

  const bind = useDrag(
    ({ first, movement: [mx], last, velocity: [vx] }) => {
      if (first) movedRef.current = false;
      if (last) {
        const triggered = Math.abs(mx) > THRESHOLD || Math.abs(vx) > 0.5;
        if (triggered && mx < 0) {
          setOffsetX(-600);
          setTimeout(() => removeItem(item.id), 220);
        } else if (triggered && mx > 0) {
          setOffsetX(600);
          setTimeout(() => view === "archived" ? unarchiveItem(item.id) : archiveItem(item.id), 220);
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

  const showDelete  = offsetX < -12;
  const showArchive = offsetX > 12;

  return (
    <div
      className="relative overflow-hidden"
      style={{ borderRadius: CARD_RADIUS }}
      data-testid="item-card"
      {...longPressHandlers}
    >
      {/* Action hint — color and icon adapt to swipe direction */}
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

      {/* Card — slides over the background hints */}
      <div
        {...bind()}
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
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: dragging ? "none" : "transform 0.28s cubic-bezier(0.25,0.46,0.45,0.94)",
          touchAction: "pan-y",
          userSelect: "none",
          willChange: "transform",
          borderRadius: CARD_RADIUS,
          boxShadow: "0 2px 4px rgba(0,0,0,0.05)",
        }}
        className={`flex gap-3 border border-gray-100 bg-white p-3 ${
          itemHref ? "cursor-pointer" : ""
        } ${item.is_read ? "opacity-50" : ""} ${
          showDelete ? "ring-1 ring-red-100" : showArchive ? "ring-1 ring-amber-100" : ""
        }`}
      >
        {/* Thumbnail: the source site's logo (favicon); app glyph on miss. The
            page-thumbnail image (cover_url) is still saved but no longer shown
            here — reserved for a future offline-reading header. */}
        <CardThumbnail src={item.favicon_url} padding={12} />

        {/* Content */}
        <div className="min-w-0 flex-1">
          {/* Title: single line, ellipsis, no wrap. */}
          <span className="block truncate text-sm font-medium text-gray-900">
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
      </div>
    </div>
  );
}
