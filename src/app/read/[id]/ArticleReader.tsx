"use client";

import Link from "next/link";
import type { Item } from "@/lib/db";
import { useEffect, useState } from "react";
import { offlineDb } from "@/lib/offline-db";

interface Props {
  item: Item;
}

export default function ArticleReader({ item }: Props) {
  const [html, setHtml] = useState(item.content_html ?? "");

  useEffect(() => {
    // Try to get content from IndexedDB if server didn't provide it
    if (!html) {
      offlineDb.items.get(item.id).then((local) => {
        if (local?.content_html) setHtml(local.content_html);
      });
    }
  }, [item.id, html]);

  return (
    <div className="min-h-screen bg-white">
      <header className="sticky top-0 z-10 bg-white border-b border-gray-200 px-4 py-3 flex items-center gap-3">
        <Link href="/" className="text-gray-500 hover:text-gray-800 text-lg">
          ←
        </Link>
        <h1 className="flex-1 font-medium text-gray-900 truncate">{item.title}</h1>
        {item.url && (
          <a
            href={item.url}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs text-gray-400 hover:text-blue-600"
          >
            Original ↗
          </a>
        )}
      </header>

      <main className="max-w-2xl mx-auto px-4 py-8">
        {html ? (
          <div
            className="prose prose-gray max-w-none"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <div className="text-center py-24 text-gray-400">
            <p>Content not available offline.</p>
            {item.url && (
              <a href={item.url} className="text-blue-500 underline mt-2 block">
                Open original
              </a>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
