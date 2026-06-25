self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      await self.clients.claim();
      // A fresh/updated worker starts with an empty manifest — ask any controlled
      // page to (re)send which snippets are downloaded so we serve them offline.
      const clients = await self.clients.matchAll({ includeUncontrolled: true });
      clients.forEach((c) => c.postMessage({ type: "offline:need-manifest" }));
    })(),
  ),
);

// ---- Offline reading cache --------------------------------------------------
// Serve the reading view's DATA calls from one named cache so a downloaded
// passage reads with zero network. This MUST stay in sync with
// src/lib/offline-cache.ts (cache name + which paths are cacheable) — guarded by
// tests/unit/sw-offline.test.ts. "Download" warms this cache from the page
// (offline-download.ts cache.put) and announces the snippet id below.
const OFFLINE_CACHE = "reader-offline-v1";

// The set of snippet ids the user has downloaded. The SW only intervenes for
// THESE — every other request passes through untouched, so normal playback and
// the e2e `page.route` stubs are never hijacked. The page keeps this in sync via
// postMessage (full-list replace) on load, after a download/remove, and when we
// ask (offline:need-manifest above). In-memory by design: the data-only offline
// scope means the app stays loaded, and the page re-announces on load/focus.
let downloaded = new Set();
self.addEventListener("message", (event) => {
  const data = event.data;
  if (data && data.type === "offline:manifest" && Array.isArray(data.ids)) {
    downloaded = new Set(data.ids);
  }
});

// Classify a same-origin reader path into the cacheable resource it is + its
// snippet id, or null (marker stream / refine / reorder / list / anything else
// are NEVER cached — offline, useAlignment's /align poll resolves from this cache
// instead of the live /clip/markers stream).
function classifyReaderPath(pathname) {
  const parts = pathname.split("/").filter(Boolean); // ["api","snippets",id,sub?]
  if (parts[0] !== "api" || parts[1] !== "snippets") return null;
  const id = parts[2];
  if (!id) return null; // the list endpoint
  const sub = parts[3];
  if (sub === undefined) return { kind: "snippet", id };
  if (sub === "tts") return { kind: "audio", id };
  if (sub === "align") return { kind: "align", id };
  return null; // clip/markers, refine, reorder, …
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  const res = classifyReaderPath(url.pathname);
  // Only take over requests for a DOWNLOADED snippet; everything else is left to
  // the network exactly as if this handler didn't exist.
  if (!res || !downloaded.has(res.id)) return;

  if (res.kind === "snippet") {
    // Mutable: stay fresh online (network-first), fall back to the downloaded
    // copy offline.
    event.respondWith(
      fetch(req)
        .then((r) => {
          if (r && r.status === 200) {
            const copy = r.clone();
            caches.open(OFFLINE_CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return r;
        })
        .catch(() => caches.open(OFFLINE_CACHE).then((c) => c.match(req)).then((hit) => hit || Response.error())),
    );
    return;
  }

  // audio (immutable ?v=) + align: cache-first. A hit serves with no network; a
  // miss (or a 204 "not ready" for align) falls through to the network. The
  // download is the only writer, so there's no opportunistic store here.
  event.respondWith(
    caches.open(OFFLINE_CACHE).then((cache) => cache.match(req).then((hit) => hit || fetch(req))),
  );
});

// Web Push: show the incoming share notification. The server sends a JSON
// payload { title, url }; `title` is the full, pre-formatted message
// ("{name} shared a {snippet|link} with you: {title}") and IS the notification
// text. `url` is where a tap should land.
self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }
  const title = data.title || "Atrium";
  event.waitUntil(
    self.registration.showNotification(title, {
      body: data.body || "",
      icon: "/icons/icon-192.png",
      badge: "/icons/icon-192.png",
      data: { url: data.url || "/shared" },
    })
  );
});

// Tapping the notification focuses an existing tab (navigating it to the share)
// or opens a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/shared";
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ("focus" in client) {
            if ("navigate" in client) client.navigate(url).catch(() => {});
            return client.focus();
          }
        }
        return self.clients.openWindow(url);
      })
  );
});
