// Keeps the service worker's in-memory "downloaded snippets" manifest in sync
// with the page's localStorage records. The SW only serves the offline cache for
// snippets in this manifest (so it never hijacks normal playback or the e2e
// route stubs); the page owns the truth and pushes it down.

import { downloadedIds } from "./offline-state";

const MANIFEST = "offline:manifest";
const NEED_MANIFEST = "offline:need-manifest";

// Push the full set of downloaded ids to the controlling SW (best-effort no-op
// when there's no controller / no SW support).
export function postManifestToSW(): void {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: MANIFEST, ids: downloadedIds() });
  } catch {
    /* no SW / blocked */
  }
}

// Wire the page→SW manifest sync for the app's lifetime: post once the worker is
// ready, again on controller change, and whenever the SW (re)starts and asks.
// Returns a cleanup fn. Safe to call without SW support.
export function startManifestSync(): () => void {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return () => {};
  const sw = navigator.serviceWorker;
  const post = () => postManifestToSW();
  const onMessage = (e: MessageEvent) => {
    if (e.data && e.data.type === NEED_MANIFEST) post();
  };
  sw.ready.then(post).catch(() => {});
  post();
  sw.addEventListener("message", onMessage);
  sw.addEventListener("controllerchange", post);
  return () => {
    sw.removeEventListener("message", onMessage);
    sw.removeEventListener("controllerchange", post);
  };
}
