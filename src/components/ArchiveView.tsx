"use client";

import { useItems } from "@/context/ItemsContext";
import { useSnippets } from "@/context/SnippetsContext";
import ItemCard from "./ItemCard";
import SnippetCard from "./SnippetCard";

// Unified Archive: archived reading-list items and archived snippets together.
// Snippet cards carry a "Snippet" badge so the two types are distinguishable.
// Swipe right on either to restore. Both contexts are provided by the page.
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
        <p className="text-sm mt-1">Swipe right on any item or snippet to archive it</p>
      </div>
    );
  }

  // Links stack on top, snippets below — each newest-archived-first (the db
  // queries order by updated_at desc, i.e. most recently archived on top).
  return (
    <div className="flex flex-col gap-3 p-4">
      {items.map((item) => (
        <ItemCard key={item.id} item={item} />
      ))}
      {snippets.map((s) => (
        <SnippetCard key={s.id} snippet={s} />
      ))}
    </div>
  );
}
