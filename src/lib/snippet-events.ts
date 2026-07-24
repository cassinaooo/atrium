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

// The coarser sibling: "rows may have appeared/changed — refetch". Fired when a
// list operation RELEASES rows back into the Collection (delete-list with
// release-items, remove-from-list from the reading view): the mounted
// Items/Snippets providers can't know about those rows (they were filtered out
// of their fetch while inside the list), so a drop-by-id signal can't cover it.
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
