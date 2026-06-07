"use client";

import { useItems } from "@/context/ItemsContext";
import { useSnippets } from "@/context/SnippetsContext";
import ItemCard from "./ItemCard";
import SnippetCard from "./SnippetCard";

// Unified Archive: archived reading-list items and archived snippets together.
// Type is inferrable from each card's footer (URL vs. word count / listen time).
// Use a card's 3-dots menu → Restore to bring it back. Both contexts are
// provided by the page.
export default function ArchiveView() {
  const { items, loading: itemsLoading } = useItems();
  const { snippets, loading: snippetsLoading } = useSnippets();

  if (itemsLoading || snippetsLoading) {
    return (
      <div className="flex flex-col gap-3 p-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-20 rounded-xl bg-gray-100 animate-pulse" />
        ))}
      </div>
    );
  }

  if (items.length === 0 && snippets.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-gray-400">
        <p className="text-4xl mb-4">📭</p>
        <p className="text-lg font-medium">Nothing archived yet</p>
        <p className="text-sm mt-1">Use a card&apos;s ⋯ menu to archive items and snippets</p>
      </div>
    );
  }

  // One combined stack: links and snippets interleaved, most-recently-archived
  // first (updated_at desc — the last thing archived sits on top), regardless of
  // type. updated_at is an ISO string, so string compare == chronological.
  const merged = [
    ...items.map((i) => ({ kind: "item" as const, ts: i.updated_at, data: i })),
    ...snippets.map((s) => ({ kind: "snippet" as const, ts: s.updated_at, data: s })),
  ].sort((a, b) => b.ts.localeCompare(a.ts));

  return (
    <div className="flex flex-col gap-3 p-4">
      {merged.map((m) =>
        m.kind === "item" ? (
          <ItemCard key={`item-${m.data.id}`} item={m.data} />
        ) : (
          <SnippetCard key={`snippet-${m.data.id}`} snippet={m.data} />
        )
      )}
    </div>
  );
}
