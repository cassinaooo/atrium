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
