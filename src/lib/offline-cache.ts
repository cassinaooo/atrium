// Client-side offline cache for the reading view.
//
// The reader makes three kinds of network call that, together, are everything a
// passage needs to read with NO network (text + audio + alignment):
//   • audio     GET /api/snippets/<id>/tts?v=<ver>&seg=<n>   (content-addressed, immutable)
//   • alignment GET /api/snippets/<id>/align?seg=<n>         (settled 200 only)
//   • snippet   GET /api/snippets/<id>                       (the full row, incl. markdown)
// "Downloading" warms these into ONE named Cache Storage cache; the service
// worker (public/sw.js) then serves them cache-first so a downloaded passage
// needs zero network at read time. The live marker stream
// (/clip/markers) is intentionally NEVER cached — offline, useAlignment's /align
// poll floor resolves from this cache instead.
//
// We use the Cache API (not IndexedDB) because the reader fetches audio through
// THREE mechanisms — the MSE pump's raw fetch, warm-ahead, and the native
// <audio>.src element — and only a service worker reading this cache can serve
// all three transparently, so the reader components are reused verbatim. The
// matcher below is shared in spirit with the inline copy in public/sw.js; keep
// the cache name and path rules in sync (guarded by tests/unit/sw-offline.test.ts).

import { BASE_PATH } from "./base-path";

export const OFFLINE_CACHE_NAME = "reader-offline-v1";

export type ReaderResourceKind = "audio" | "align" | "snippet";

export interface ReaderResource {
  kind: ReaderResourceKind;
  id: string;
}

// Pure: classify a same-origin reader URL into the cacheable resource it is, or
// null when it must NOT be cached (marker stream, refine, reorder, the list,
// anything else). Accepts absolute or root-relative URLs.
export function classifyReaderUrl(rawUrl: string): ReaderResource | null {
  let pathname: string;
  try {
    pathname = new URL(rawUrl, "http://_").pathname;
  } catch {
    return null;
  }
  // Base-path tolerant: served under /app in the real app, bare in unit tests.
  if (BASE_PATH && pathname.startsWith(`${BASE_PATH}/`)) {
    pathname = pathname.slice(BASE_PATH.length);
  }
  // ["", "api", "snippets", id?, sub?]
  const parts = pathname.split("/").filter((p) => p.length > 0);
  if (parts[0] !== "api" || parts[1] !== "snippets") return null;
  const id = parts[2];
  if (!id) return null; // the list endpoint
  const sub = parts[3];
  if (sub === undefined) return { kind: "snippet", id };
  if (sub === "tts") return { kind: "audio", id };
  if (sub === "align") return { kind: "align", id };
  return null; // clip/markers, refine, reorder, …
}

export function urlBelongsToSnippet(rawUrl: string, id: string): boolean {
  return classifyReaderUrl(rawUrl)?.id === id;
}

function cacheStorage(): CacheStorage | null {
  return typeof caches !== "undefined" ? caches : null;
}

// Open the single offline cache, or null when Cache Storage is unavailable (SSR,
// or a browser without the API). All callers no-op gracefully on null.
export async function openOfflineCache(
  cs: CacheStorage | null = cacheStorage(),
): Promise<Cache | null> {
  if (!cs) return null;
  return cs.open(OFFLINE_CACHE_NAME);
}

// Remove every cached entry that belongs to one snippet — used when its content
// changes (edit / refine) so a stale offline copy is never served, and on an
// explicit "remove download".
export async function clearSnippetFromCache(
  id: string,
  cs: CacheStorage | null = cacheStorage(),
): Promise<void> {
  const cache = await openOfflineCache(cs);
  if (!cache) return;
  const keys = await cache.keys();
  await Promise.all(
    keys.map((req) => (urlBelongsToSnippet(req.url, id) ? cache.delete(req) : Promise.resolve(false))),
  );
}
