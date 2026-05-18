"use client";

import Image from "next/image";
import Link from "next/link";
import type { Item } from "@/lib/db";
import { useItems } from "@/context/ItemsContext";

interface Props {
  item: Item;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dragHandleProps?: Record<string, any>;
}

const TYPE_LABEL: Record<string, string> = {
  link: "Article",
  pdf: "PDF",
  epub: "EPUB",
};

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

export default function ItemCard({ item, dragHandleProps }: Props) {
  const { removeItem, toggleRead } = useItems();
  const coverUrl = safeHttpsUrl(item.cover_url);
  const itemHref = safeHref(item.url);

  return (
    <div
      className={`flex gap-3 rounded-xl border bg-white p-4 shadow-sm transition-opacity ${
        item.is_read ? "opacity-50" : ""
      }`}
    >
      {/* Drag handle */}
      <div
        {...dragHandleProps}
        className="flex-shrink-0 cursor-grab text-gray-300 hover:text-gray-500 select-none pt-1"
        title="Drag to reorder"
      >
        ⠿
      </div>

      {/* Cover image — proxied through Next.js image optimizer (no unoptimized flag) */}
      {coverUrl && (
        <div className="flex-shrink-0 w-16 h-16 relative rounded-lg overflow-hidden bg-gray-100">
          <Image
            src={coverUrl}
            alt=""
            fill
            className="object-cover"
          />
        </div>
      )}

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-start justify-between gap-2">
          <Link
            href={`/read/${item.id}`}
            className="font-medium text-gray-900 hover:text-blue-600 line-clamp-2 leading-snug"
          >
            {item.title}
          </Link>
          <span className="flex-shrink-0 text-xs text-gray-400 bg-gray-100 rounded px-1.5 py-0.5">
            {TYPE_LABEL[item.type] ?? item.type}
          </span>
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

      {/* Actions */}
      <div className="flex flex-col gap-1 flex-shrink-0">
        <button
          onClick={() => toggleRead(item.id)}
          className="text-xs text-gray-400 hover:text-blue-600 transition-colors"
          title={item.is_read ? "Mark unread" : "Mark read"}
        >
          {item.is_read ? "↩" : "✓"}
        </button>
        <button
          onClick={() => removeItem(item.id)}
          className="text-xs text-gray-400 hover:text-red-500 transition-colors"
          title="Delete"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
