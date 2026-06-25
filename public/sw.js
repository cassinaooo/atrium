self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// ---- Offline reading cache --------------------------------------------------
// Serve the reading view's DATA calls from one named cache so a downloaded
// passage reads with zero network. This MUST stay in sync with
// src/lib/offline-cache.ts (cache name + which paths are cacheable) — guarded by
// tests/unit/sw-offline.test.ts. "Download" warms this cache from the page
// (offline-download.ts cache.put); the SW only SERVES it (+ opportunistically
// warms immutable audio on normal plays).
const OFFLINE_CACHE = "reader-offline-v1";

// Classify a same-origin reader path into the cacheable resource it is, or null
// (marker stream / refine / reorder / list / anything else are NEVER cached —
// offline, useAlignment's /align poll resolves from this cache instead of the
// live /clip/markers stream).
function classifyReaderPath(pathname) {
  const parts = pathname.split("/").filter(Boolean); // ["api","snippets",id,sub?]
  if (parts[0] !== "api" || parts[1] !== "snippets") return null;
  const id = parts[2];
  if (!id) return null; // the list endpoint
  const sub = parts[3];
  if (sub === undefined) return "snippet";
  if (sub === "tts") return "audio";
  if (sub === "align") return "align";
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
  const kind = classifyReaderPath(url.pathname);
  if (!kind) return; // pass through to the network untouched

  if (kind === "snippet") {
    // Mutable: stay fresh online (network-first), fall back to the downloaded
    // copy offline.
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(OFFLINE_CACHE).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.open(OFFLINE_CACHE).then((c) => c.match(req)).then((hit) => hit || Response.error()))
    );
    return;
  }

  if (kind === "audio") {
    // Immutable (?v= is content-addressed): cache-first, and opportunistically
    // warm so even a normal online play helps a later offline read.
    event.respondWith(
      caches.open(OFFLINE_CACHE).then((cache) =>
        cache.match(req).then((hit) => {
          if (hit) return hit;
          return fetch(req).then((res) => {
            if (res && res.status === 200) cache.put(req, res.clone()).catch(() => {});
            return res;
          });
        })
      )
    );
    return;
  }

  // align: serve the downloaded alignment cache-first; on a miss go to the
  // network WITHOUT storing (the URL isn't content-addressed — only the explicit
  // download writes it, paired with bust-on-edit). A 204 "not ready" is never a
  // hit, so it naturally falls through to the network.
  event.respondWith(
    caches.open(OFFLINE_CACHE).then((cache) =>
      cache.match(req).then((hit) => hit || fetch(req))
    )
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
