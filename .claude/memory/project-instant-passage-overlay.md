---
name: project-instant-passage-overlay
description: Home→passage is an instant client overlay (no route nav); reading view derived in-browser
metadata: 
  node_type: memory
  type: project
  originSessionId: acfa753d-2e93-4dc3-8268-0ceedc3d41f3
---

PR `feat/instant-passage-overlay` (branch off main, 2026-06-23): made home→passage **instant**.

**Root cause (validated):** the old `/snippets/[id]` was a full Server Component — tapping a card did a cold RSC round-trip with a serial server waterfall (auth → getSnippet → markdown render → `planReading` → per-seg render). No prefetch (imperative `router.push`). That mandated-server-GET is the "browser GET" lag the owner felt.

**Decision (owner picked "full overlay SPA"):** the home list already holds the FULL snippet (`/api/snippets` returns `body_markdown`/`refined_markdown`/`speech_text`/`audioVersion`), so render from memory with zero fetch.
- `ReaderProvider` (root layout, like `ShareProvider`) renders the reading view as a full-screen client **overlay** (`ReaderOverlay`, `.reader-overlay` z-index 44: above home masthead 30/nav 40/fab 35, below `MiniPlayer` 45 + sheets 50+). Card calls `openReader(entry.snippet)`. No provider hoist needed — `SnippetView` only needs Player/Share/Confirm (already root).
- `src/lib/reader-props.ts` (`readerPropsFromSnippet`) derives `renderedHtml`+`segments`+`audioVersion` IN-BROWSER (`planReading` + `renderMarkdownClient` + `clipVersion`). All browser-safe; NO `audio-cache.ts` import (node crypto).
- `src/lib/clip-version.ts` = cyrb53 base36 for the per-seg `?v=`. KEY INSIGHT: `?v=` need NOT equal the server sha256 — the `/tts` route derives the real storage key from `?seg=N` (`renderClip`); `v` is only a browser cache-buster. So no node crypto client-side, fully sync/instant.

**Gotchas / non-obvious:**
- URL via **native `history.pushState`** (Next 16 App Router tracks it via `usePathname`). ONE `usePathname` effect in `ReaderProvider`: open→no-op, navigate-away→close, Back-onto-held-passage-URL→**reopen + freshen** (refetch, since native pushState leaves HOME in Next's route slot — Next never route-rendered the passage). Without reopen, Back from `/edit` showed bare home under a stale `/snippets/[id]` URL (no back-button) — this broke `edit-back-nav.spec`.
- Cold load of `/snippets/[id]` (deep-link/refresh/share) = thin route: server does ONLY `auth()`+`getSnippet`, then mounts reader **client-only** (`SnippetReaderClient` via `next/dynamic({ssr:false})`, skeleton fallback) — because `renderMarkdownClient` (DOMPurify) returns "" during SSR → else hydration-mismatch the reading HTML. Overlay is unaffected (pure client, instant).
- `SnippetView` got `onExit`/`onContentRefresh` seams replacing its 4 `router.push("/")`/`router.refresh()` calls — same component works in overlay (close+refetch) and route (router defaults). `SnippetReader` wraps it.
- Archive/delete from the overlay fires `notifySnippetRemoved` (`src/lib/snippet-events.ts`) → home `SnippetsContext` drops the row (old route got this free via remount on `router.push("/")`; overlay leaves home mounted).
- Play-chip is now `<a href="/snippets/[id]">` intercepting left-click → `openReader` (keeps role=link for `collection.spec`; cmd/middle-click opens the route fallback). `?play=1` was vestigial (never consumed).
- `snippet-tts.spec` asserted `?v=` is 64-hex sha256 → updated to `[0-9a-z]+` (clipVersion). `render-markdown.ts` (server sanitizer) is now orphaned but KEPT (tested, jsdom-free primitive).

**Measured** (localhost, no network): overlay ~70ms median vs old route ~126ms (max 423 vs 179) — gap widens on a real device (only old path pays browser→Vercel+DB RTT). Full suite green: 831 unit/api + 123 ui.

Related: [[project-audio-player]] [[project-sentence-highlight]] [[project-direct-pg]] [[feedback-local-devserver-flaky]]
