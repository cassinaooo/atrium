self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      await self.clients.claim();
      // Drop any stale shell cache from a previous SHELL_CACHE version, but keep
      // the two live caches (downloaded reader data + the current app shell).
      const keep = new Set([OFFLINE_CACHE, SHELL_CACHE]);
      const names = await caches.keys();
      await Promise.all(names.map((n) => (keep.has(n) ? null : caches.delete(n))));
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

// ---- Offline APP SHELL ------------------------------------------------------
// The download cache above only covers a passage's DATA. It says nothing about
// the app itself: launching the installed PWA cold while offline issues a
// top-level navigation for the document + its hashed JS/CSS chunks, and without
// these cached that launch hits the network, fails, and home never renders (the
// browser shows its own offline screen). So we ALSO keep an app-shell cache:
//   • navigations (the document)   → network-first, fall back to the cached "/" shell
//   • /_next/static, icons, …      → cache-first (content-hashed → immutable)
//   • the home-shell data (list +   → network-first, so home shows the last-seen
//     profile) endpoints              passages + avatar offline (downloaded ones
//                                     then read from OFFLINE_CACHE)
// All three only reach the network when ONLINE; offline they serve the cached
// copy instead of failing. Kept separate from OFFLINE_CACHE so an explicit
// "remove download" never evicts the shell, and vice-versa.
// v2: shell entries are keyed under /app since the basePath move.
const SHELL_CACHE = "reader-shell-v2";

// A same-origin static asset safe to serve cache-first: Next's content-hashed
// build output (new content ⇒ new URL, so a stale hit is impossible) plus the
// installable-PWA chrome (icons, manifest, favicon).
function isStaticAsset(pathname) {
  return (
    pathname.startsWith("/app/_next/static/") ||
    pathname.startsWith("/app/icons/") ||
    pathname === "/app/manifest.json" ||
    pathname === "/app/favicon.ico"
  );
}

// The home-shell DATA the masthead + merged list need to render: the two list
// endpoints (Articles + Passages) and the signed-in profile (the avatar). Keyed
// WITH their query so active vs. ?status=archived stay apart. Snippet sub-paths
// (/api/snippets/<id>/…) are the downloaded-data cache's job, not this.
function isShellData(pathname) {
  return (
    pathname === "/app/api/items" ||
    pathname === "/app/api/snippets" ||
    pathname === "/app/api/profile"
  );
}

// Network-first: when online, fetch + refresh the cached copy; when the fetch
// fails (offline), serve the cached copy. `rootFallback` adds the "/" app-shell
// as a last resort so a deep-link navigation offline still boots home.
function networkFirst(req, rootFallback) {
  return fetch(req)
    .then((r) => {
      if (r && r.ok) {
        const copy = r.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(req, copy)).catch(() => {});
      }
      return r;
    })
    .catch(() =>
      caches.open(SHELL_CACHE).then((c) =>
        c
          .match(req)
          .then((hit) => hit || (rootFallback ? c.match("/app") : undefined))
          .then((hit) => hit || Response.error()),
      ),
    );
}

// Cache-first for immutable static assets: a hit serves with no network; a miss
// fetches and stores for next time (so the first online visit warms the shell).
function cacheFirst(req) {
  return caches.open(SHELL_CACHE).then((cache) =>
    cache.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((r) => {
        if (r && r.ok) {
          const copy = r.clone();
          cache.put(req, copy).catch(() => {});
        }
        return r;
      });
    }),
  );
}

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
  // Served under the /app base path — shift it off before matching.
  const parts = pathname.split("/").filter(Boolean); // ["app","api","snippets",id,sub?]
  if (parts[0] === "app") parts.shift();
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
  // Anything that isn't a DOWNLOADED snippet's data falls to the app-shell layer:
  // serve the document, its static chunks, and the home list offline so the
  // installed PWA actually opens. A request that matches none of these passes
  // through untouched (return), exactly as if this handler didn't exist — so the
  // e2e `page.route` stubs and normal playback are never hijacked.
  if (!res || !downloaded.has(res.id)) {
    if (req.mode === "navigate") {
      event.respondWith(networkFirst(req, true));
    } else if (isStaticAsset(url.pathname)) {
      event.respondWith(cacheFirst(req));
    } else if (isShellData(url.pathname)) {
      event.respondWith(networkFirst(req, false));
    }
    return;
  }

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
      icon: "/app/icons/icon-192.png",
      badge: "/app/icons/icon-192.png",
      data: { url: data.url || "/app/shared" },
    })
  );
});

// Tapping the notification focuses an existing tab (navigating it to the share)
// or opens a new one.
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/app/shared";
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
