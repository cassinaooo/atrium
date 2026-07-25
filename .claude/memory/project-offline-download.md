---
name: project-offline-download
description: "Download a passage for fully-offline reading (SW + Cache API, manifest-gated); the offline cache layer's shape + gotchas"
metadata: 
  node_type: memory
  type: project
  originSessionId: 40bb97ef-797c-47d6-9806-245686f138c7
---

PR #168 (branch `feature/offline-clips-download`, off main): explicitly **download a
passage** → read it (full reader: playback + sentence highlight + scrubber) with the
**network disabled**. "Download" = warm a client-side cache COMPLETELY ahead of use.
Builds on [[project-instant-passage-overlay]] / [[project-audio-player]] /
[[project-forced-alignment-streaming]].

**Architecture = Service Worker + Cache API, NOT IndexedDB.** The reader fetches audio
3 ways — the MSE pump's raw `fetch` (`audio-engine.ts`), `warmAhead`, AND the native
`<audio>.src` — so only a SW reading the cache can serve all three transparently → the
reader components are **reused verbatim, no fork** (an IDB seam can't cover `<audio src>`).
Files: `src/lib/offline-cache.ts` (named cache `reader-offline-v1` + pure `classifyReaderUrl`
→ audio/align/snippet, NEVER `/clip/markers`), `offline-download.ts` (`planDownload` reuses
`segmentTracks` so cache keys MATCH what the player fetches + resumable/batched injectable
`runDownload`), `offline-state.ts` (localStorage record keyed by `audioVersion` +
`downloadedIds()`), `offline-manifest.ts`+`OfflineManifestSync`, `useOfflineDownload`/`useOnline`
hooks, `public/sw.js` fetch handler, `OfflineBanner`. UI in `SnippetView`: Download icon left
of Edit, `Downloading — x%`, `• available offline` chip (tap→remove dialog), edit/refine
warns+busts. `offline.download.*` telemetry events.

**THE critical gotcha — manifest-gate the SW or it hijacks ALL playback.** The SW must
serve cache-first ONLY for snippets the user actually downloaded — an in-memory `Set` of ids
fed by `postMessage` from the page (`offline:manifest`; SW asks `offline:need-manifest` on
activate; page re-announces on load/controllerchange). WITHOUT the gate the SW intercepts
`/tts` for EVERY snippet and **broke 3 existing audio e2e specs** (snippet-tts, player-queue)
because **Playwright `page.route` does NOT intercept a service worker's OWN `fetch`** (so the
stub is bypassed → real /tts → no Vertex → fail). `context.route` DOES reach SW fetches. No
opportunistic caching — the download (`cache.put` from the page) is the sole writer.

**`/align` is poll-to-settle, not a GET-and-cache.** A miss returns **204 + enqueues** a
Cloud Run align job (`align/route.ts`); 200 only once it finishes. So the orchestrator polls
each paragraph to a settled 200 in **batches of ~6** (the user's "5–10"), best-effort
(unsettled → estimate covers it offline). `/align` is `no-store` + NOT content-addressed, but
the SW Cache API stores it anyway — kept correct by busting the snippet's cache on edit/refine
(`audioVersion` change). Audio `?v=` is content-addressed (immutable) so it's trivially safe.

**Scope WAS data-only; PR #171 added the app-shell cache (cold offline relaunch).** Originally
the SW cached only reader data (tts/align/snippet payload), NOT the JS app-shell — so opening
the installed PWA cold while offline failed ("you're offline", home never rendered); offline
only worked if home was loaded ONLINE first (warm in-memory list → instant overlay). PR #171
(`fix/offline-pwa-cold-launch`) adds a SEPARATE `reader-shell-v1` cache in `public/sw.js`:
navigations → **network-first** (fall back to cached `/` shell), `/_next/static`+icons+manifest
→ **cache-first** (content-hashed ⇒ never stale), and home-shell data `/api/items`
`/api/snippets` `/api/profile` → **network-first** (so home shows last-seen passages+avatar
offline; downloaded ones still read from `reader-offline-v1`). Network-first is the key: online
ALWAYS fetches fresh, so it does NOT reopen the [[project-client-freshness]] VersionWatch
staleness problem (the original reason shell-caching was avoided). `activate` now prunes stale
shell caches (keep-set = both live caches). Non-matching requests still pass through, so
playback + e2e route stubs are untouched. New `offline-cold-launch.spec.ts` (PROD build): warm
online → `context.route("**/*", abort)` + setOffline → fresh `goto("/")` still renders home.
Limit: a passage NEVER opened online has no cached shell → its first-ever offline launch still
falls to the browser offline screen. **FOOTGUN this introduced:** the SW now intercepts the
LIST endpoints `/api/items` + `/api/snippets` (network-first), so once the SW controls the page
a `page.route("**/api/items**", …)` stub is BYPASSED (page.route can't reach the SW's own fetch)
— use `context.route` for any test stubbing/delaying these. This broke nav-loading's skeleton
test (delayed /api/items via page.route → no delay when SW-controlled → no skeleton); fixed by
switching it to `context.route`. Snippet SUB-paths (`/api/snippets/<id>` payload, `/tts`,
`/refine`) are NOT shell-data and only intercepted for DOWNLOADED ids, so their page.route
stubs still work. (Aside: `continue-playback.spec` audio-timing tests flake under 4-worker load
on this VM — pass serially, unrelated to the SW.)

**E2E gotchas (`offline-download.spec.ts`, PROD build only — snippet pages 500 under `next dev`):**
- Playwright **`context.setOffline(true)` does NOT route the SW's own `fetch`** through the
  offline emulation → a cache MISS still reaches the server. Kill the network deterministically
  with `context.route(/api\/snippets\//, r=>r.abort())` (proven to reach the SW since the
  download stub did); keep `setOffline` for `navigator.onLine`→banner.
- The download TTS stub MUST be `context.route` (not `page.route`) so the SW's fetch is served.
- `unrouteAll()` before the offline phase (a route fulfillment ignores setOffline → masks the
  positive control). `unroute(pattern, handler)` with a fresh RegExp does NOT match.
- Estimate mode (CI default): highlight+scrubber derive from the client estimate → no align
  network needed offline; audio-from-cache is the real proof. Alignment-on offline = unit-only
  (no aligner in CI).

**Known limits (documented in PR):** iOS native `<audio>` uses Range(206) which SWs can't
cache transparently — primary target (Fold 6/Android) uses the MSE 200 path. SW manifest is
in-memory (page re-announces; fine for warm-app data-only scope). Legacy `no-offline`
guards (`no-file-routes.test.ts` / `no-offline-downloads.spec.ts`) target the OLD abandoned
file-upload attempt and stay valid; updated the sw.js guard to allow the hand-rolled Cache-API
SW (still bars workbox/IndexedDB/next-pwa).

**Banner layout (PR #169, post-merge fix).** `OfflineBanner` was a `position:fixed` overlay →
covered the sticky `.masthead` (z-30). Fix: render it as an IN-FLOW `position:sticky` strip as
the FIRST child of `<body>` so it reserves space + pushes the masthead down; while offline,
`OfflineBanner` toggles `html.is-offline` which offsets every `.masthead` (ONE shared class =
home `AppHeader` + `ReaderHeader`) via `top: var(--masthead-top)` = `--offline-banner-h`
(`calc(env(safe-area-inset-top) + 28px)`) and drops the masthead's now-doubled safe-area
padding. Online = renders null, masthead top defaults 0px (no change). Reader overlay is
`position:fixed` z-44 < banner z-61, so the banner still paints over it.

**Banner WRAP gotcha (PR #172).** That `--masthead-top: --offline-banner-h` was a SINGLE-LINE
estimate (28px). On narrow widths (Fold COVER screen 344px — NOT the 884px primary) the banner
text wraps → real height 41px, so the masthead stayed pinned 13px too high and the taller
sticky banner (z-61) covered the masthead title on scroll. Fix: `OfflineBanner` MEASURES its own
height (`ResizeObserver`) and pins `--masthead-top` to the exact px via an inline custom property
(overrides the CSS default, which stays as the correct first-paint/SSR single-line fallback).
Regression spec `offline-banner-layout.spec.ts` asserts masthead sticky `top` == banner
`offsetHeight` at 344px (no DB needed; pure layout). Bug only shows on narrow viewports + scroll.

**Banner OVERLAY gotcha (PR #172, same fix).** The above fixed the IN-FLOW mastheads (home +
cold `/snippets/[id]` route) but NOT the instant reading OVERLAY (home→passage, `ReaderProvider`,
`.reader-overlay`): it's `position:fixed; inset:0`, so the in-flow banner can't push it down — its
masthead rendered UNDER the banner at EVERY width incl. 884 primary. THIS is the user-visible bug
("coming from home it's occluded, a refresh isn't" — refresh = cold route, normal flow, fine). Fix:
`html.is-offline .reader-overlay { top: var(--masthead-top) }` (drop overlay below banner) +
`html.is-offline .reader-overlay .masthead { top: 0 }` (flush to the now-offset overlay top, else
the masthead's own `--masthead-top` DOUBLES the offset → gap on scroll). Overlay test needs a PROD
build (dev `/api/snippets` 500s, the pg.ts toISOString re-entrancy bug) — open overlay → go offline
→ assert overlay/masthead top >= banner bottom. NOTE seeding: the stale `npm run start` on a port
silently keeps serving (EADDRINUSE on the new one); kill by port (`lsof -ti :PORT|xargs kill`) and
`supabase db query --local` sometimes can't connect (LegacyDbConnectError) — seed via node-`pg`
against `DATABASE_URL` instead.
