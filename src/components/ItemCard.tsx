"use client";

import { useState } from "react";
import Image from "next/image";
import { useDrag } from "@use-gesture/react";
import type { Item } from "@/lib/db";
import { useItems } from "@/context/ItemsContext";

interface Props {
  item: Item;
}

function safeHttpsUrl(url: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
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
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const coverUrl = safeHttpsUrl(item.cover_url);
  const itemHref = safeHref(item.url);

  const bind = useDrag(
    ({ movement: [mx], last, velocity: [vx] }) => {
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
        setOffsetX(mx);
        setDragging(true);
      }
    },
    { axis: "x", filterTaps: true }
  );

  const showDelete  = offsetX < -12;
  const showArchive = offsetX > 12;

  return (
    <div className="relative overflow-hidden rounded-xl" data-testid="item-card">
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
        style={{
          transform: `translateX(${offsetX}px)`,
          transition: dragging ? "none" : "transform 0.28s cubic-bezier(0.25,0.46,0.45,0.94)",
          touchAction: "pan-y",
          userSelect: "none",
          willChange: "transform",
        }}
        className={`flex gap-3 rounded-xl border bg-white p-4 shadow-sm ${
          item.is_read ? "opacity-50" : ""
        } ${showDelete ? "shadow-red-100" : showArchive ? "shadow-amber-100" : ""}`}
      >
        {/* Cover image — proxied through Next.js image optimizer */}
        {coverUrl && (
          <div className="flex-shrink-0 w-16 h-16 relative rounded-lg overflow-hidden bg-gray-100">
            <Image src={coverUrl} alt="" fill className="object-cover" />
          </div>
        )}

        {/* Content */}
        <div className="flex-1 min-w-0">
          <div className="flex items-start justify-between gap-2">
            {itemHref ? (
              <a
                href={itemHref}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-gray-900 hover:text-blue-600 line-clamp-2 leading-snug"
                draggable={false}
              >
                {item.title}
              </a>
            ) : (
              <span className="font-medium text-gray-900 line-clamp-2 leading-snug">
                {item.title}
              </span>
            )}
          </div>

          {item.excerpt && (
            <p className="mt-1 text-sm text-gray-500 line-clamp-2">
              {item.excerpt}
            </p>
          )}

          {itemHref && (
            <p className="mt-1 text-xs text-gray-400 truncate">
              {new URL(itemHref).hostname}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
