// The merged "Collection" home is one list over BOTH links (items) and snippets.
// They live in separate tables with independent per-type `position` scales, so a
// single manually-orderable list needs ONE comparable key: `collection_position`
// (added to both tables, backfilled from -epoch(created_at) so newest sorts to the
// top, DB default keeps new rows at the top). This module is the pure view-layer
// glue: merge the two typed lists into one ordered sequence and compute the
// reorder bracket. No React, no fetch — unit-tested in isolation.
//
// LABELS-ONLY: an "Article" is the existing link/item, a "Passage" is the existing
// snippet. We never rename the tables/types — only relabel at this seam.

import type { Item } from "./db";
import type { Snippet } from "./snippets-db";
import type { ListSummary } from "./lists-db";

export type CollectionEntry =
  | { kind: "article"; id: string; order: number; item: Item }
  | { kind: "passage"; id: string; order: number; snippet: Snippet }
  | { kind: "list"; id: string; order: number; list: ListSummary };

// The comparable ordering key for a row. collection_position is authoritative;
// if it is somehow absent (a row created before the migration backfilled, or an
// optimistic stub) fall back to -epoch(created_at) so it still lands near the top
// by recency rather than collapsing to 0.
export function orderOf(row: {
  collection_position?: number | null;
  created_at?: string;
}): number {
  if (typeof row.collection_position === "number" && Number.isFinite(row.collection_position)) {
    return row.collection_position;
  }
  const t = row.created_at ? Date.parse(row.created_at) : NaN;
  return Number.isFinite(t) ? -t / 1000 : 0;
}

// Merge links + snippets + lists into one sequence ordered top→bottom
// (ascending collection_position; smaller = top, matching the per-type
// "restore-to-top" convention). Ties break by recency then id so the order is
// fully deterministic (important for SSR/tests and for stable dnd indices).
export function mergeCollection(
  items: Item[],
  snippets: Snippet[],
  lists: ListSummary[] = []
): CollectionEntry[] {
  const entries: CollectionEntry[] = [
    ...items.map((item): CollectionEntry => ({ kind: "article", id: item.id, order: orderOf(item), item })),
    ...snippets.map((snippet): CollectionEntry => ({ kind: "passage", id: snippet.id, order: orderOf(snippet), snippet })),
    ...lists.map((list): CollectionEntry => ({ kind: "list", id: list.id, order: orderOf(list), list })),
  ];
  return entries.sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    const at = createdAt(a), bt = createdAt(b);
    if (at !== bt) return bt - at; // newer first on a tie
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function createdAt(e: CollectionEntry): number {
  const s =
    e.kind === "article" ? e.item.created_at : e.kind === "passage" ? e.snippet.created_at : e.list.created_at;
  const t = Date.parse(s);
  return Number.isFinite(t) ? t : 0;
}

// After a drag, `finalOrder` is the desired top→bottom sequence (e.g. the result
// of dnd-kit's arrayMove). Return the collection_position bracket of the dragged
// row's NEW neighbours — `prev` is the row visually above (smaller order), `next`
// the row below (larger order) — to feed `between(prev, next)`. null = list edge.
export function bracketFor(
  finalOrder: CollectionEntry[],
  draggedId: string
): { prev: number | null; next: number | null } {
  const idx = finalOrder.findIndex((e) => e.id === draggedId);
  if (idx === -1) return { prev: null, next: null };
  const prev = idx > 0 ? finalOrder[idx - 1].order : null;
  const next = idx < finalOrder.length - 1 ? finalOrder[idx + 1].order : null;
  return { prev, next };
}
