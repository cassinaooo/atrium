import type { ListSummary } from "./lists-db";

// A tiny decoupled signal: "this snippet left the active list" (archived or deleted
// from the reading view). The reader can be an overlay over the still-mounted home list
// OR the standalone deep-link route, and it sits ABOVE the per-tab SnippetsProvider in
// neither-knows-the-other terms — so instead of threading a callback through the reader,
// the reader fires this event and SnippetsContext drops the row. (On the route the home
// list isn't mounted, so it's a harmless no-op that the tab's own refetch covers; in the
// overlay it keeps the home list live so a backed-out archive/delete doesn't linger.)

const SNIPPET_REMOVED = "snippet:removed";

export function notifySnippetRemoved(id: string): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SNIPPET_REMOVED, { detail: { id } }));
}

export function onSnippetRemoved(cb: (id: string) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (e: Event) => {
    const id = (e as CustomEvent<{ id: string }>).detail?.id;
    if (id) cb(id);
  };
  window.addEventListener(SNIPPET_REMOVED, handler);
  return () => window.removeEventListener(SNIPPET_REMOVED, handler);
}

// Targeted "a row moved INTO a list" signal — everything the mounted providers
// need to adjust OPTIMISTICALLY, with zero refetch: drop the row from the
// Items/Snippets provider, bump (or insert, when the picker just created the
// list) the count in the Lists provider. A full collection:changed refetch here
// flashed the skeleton and crawled on slow connections for every single add.
export interface AddedToListDetail {
  kind: "article" | "passage";
  // The row that moved into the list.
  id: string;
  listId: string;
  // Set when the list was created via the picker's "New list…" (the POST
  // response row) so the Lists provider can insert it instead of bumping an
  // id it has never fetched. item_count is derived receiver-side (=1).
  createdList?: Omit<ListSummary, "item_count">;
}

const ADDED_TO_LIST = "list:item-added";

export function notifyAddedToList(detail: AddedToListDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(ADDED_TO_LIST, { detail }));
}

export function onAddedToList(cb: (d: AddedToListDetail) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (e: Event) => {
    const d = (e as CustomEvent<AddedToListDetail>).detail;
    if (d) cb(d);
  };
  window.addEventListener(ADDED_TO_LIST, handler);
  return () => window.removeEventListener(ADDED_TO_LIST, handler);
}

// The coarser sibling: "rows may have appeared/changed — refetch". Fired when a
// list operation RELEASES rows back into the Collection (delete-list with
// release-items, remove-from-list from the reading view): the mounted
// Items/Snippets providers can't know about those rows (they were filtered out
// of their fetch while inside the list), so a drop-by-id signal can't cover it.
// Receivers refresh SILENTLY (no loading flag) — the stale view stays up until
// the fresh rows land.
const COLLECTION_CHANGED = "collection:changed";

export function notifyCollectionChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(COLLECTION_CHANGED));
}

export function onCollectionChanged(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(COLLECTION_CHANGED, cb);
  return () => window.removeEventListener(COLLECTION_CHANGED, cb);
}
