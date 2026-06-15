"use client";

import { useItems } from "@/context/ItemsContext";
import { useSnippets } from "@/context/SnippetsContext";
import type { CollectionEntry } from "@/lib/collection";
import CollectionRow from "./CollectionRow";
import { ListSkeleton } from "./skeletons";

// Unified Archive: archived Articles (links) and Passages (snippets) together,
// most-recently-archived first (updated_at desc — the last thing archived sits
// on top). Each row's ⋯ menu → Restore brings it back to the top of the
// Collection. Both contexts are provided by the page (archived view).
export default function ArchiveView() {
  const { items, loading: itemsLoading } = useItems();
  const { snippets, loading: snippetsLoading } = useSnippets();

  if (itemsLoading || snippetsLoading) {
    return (
      <>
        <div className="rule-flourish">Archive</div>
        <ListSkeleton />
      </>
    );
  }

  if (items.length === 0 && snippets.length === 0) {
    return (
      <>
        <div className="rule-flourish">Archive</div>
        <div className="empty">
          <div className="glyph">▢</div>
          <p style={{ marginTop: 10 }}>Nothing archived yet. Set-aside reading lands here.</p>
        </div>
      </>
    );
  }

  // updated_at is an ISO string, so a string compare is chronological.
  const entries: (CollectionEntry & { ts: string })[] = [
    ...items.map((item): CollectionEntry & { ts: string } => ({ kind: "article", id: item.id, order: 0, item, ts: item.updated_at })),
    ...snippets.map((snippet): CollectionEntry & { ts: string } => ({ kind: "passage", id: snippet.id, order: 0, snippet, ts: snippet.updated_at })),
  ].sort((a, b) => b.ts.localeCompare(a.ts));

  return (
    <>
      <div className="rule-flourish">Archive</div>
      <div className="list">
        {entries.map((entry) => (
          <CollectionRow key={`${entry.kind}-${entry.id}`} entry={entry} variant="archived" />
        ))}
      </div>
    </>
  );
}
