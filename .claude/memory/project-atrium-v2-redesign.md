---
name: project-atrium-v2-redesign
description: Atrium v2 warm-paper redesign (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: b0627b9a-ddfe-417a-8368-2e9a954e3f07
---

The production UI was reskinned to **Atrium v2** (warm paper `#fdfaf7` / graphite
`#262219` / single bronze accent **`#a75e0c`** — retuned from the original `#8c631c`
by the identity work, `--lamp rgba(167,94,12,.2)`, Inter + Source Serif 4, 2px corners)
in PR #108 on branch `redesign/atrium-v2`. Shipped design docs: `docs/atrium-v2/`
(DISCOVERY + IMPLEMENTATION, PR #158). **Labels-only** — no concept/table/route/type renames; the new
vocabulary lives only at the view layer: "Article" = link/item, "Passage" = snippet,
"Collection" = merged home, "Inbox" = `/shared`. See [[project-ui-revamp-exploration]].

**Design system** lives in `src/app/globals.css` (ported from `proto/atrium-v2`): the
`:root` tokens + semantic classes (`.masthead`, `.tabbar`, `.card`, `.thumb-glyph`,
`.type-tag`, `.mini`, `.scrub`, `.prose`, `.refine`, `.dialog`, `.sheet`, `.setting-card`,
`.fab`). Icons: `src/components/atrium-icons.tsx`. Fonts in `layout.tsx`
(`--font-inter`, `--font-source-serif`). Don't reach for Tailwind utilities for chrome —
use the semantic classes.

**Nav/IA:** bottom `.tabbar` (`MainNav`) with 4 tabs Collection(`/`) · Inbox(`/shared`) ·
Archive(`/archive`) · Settings(`/settings`). Settings moved INTO the `(tabs)` group (now a
primary tab, no back button). The standalone Snippets list tab is gone — `(tabs)/snippets/page.tsx`
`redirect("/")`. testids preserved: `tab-active`(Collection)/`tab-shared`/`tab-archive`/`tab-settings`.

**Merged Collection ordering (the gotcha):** links + snippets render in ONE list
(`CollectionList` → `mergeCollection()` in `src/lib/collection.ts`) ordered by a NEW
additive `collection_position double precision` column on BOTH `items` + `snippets`
(migration `20260615000000`). Backfilled from `-epoch(created_at)`; **DB default
`-extract(epoch from now())`** drops new rows at the top with no insert-path code.
Cross-type drag writes it via `POST /api/collection/reorder` (`reorderInCollection` on
Items/SnippetsContext). Per-type `position` is retained ONLY for the Archive lists.
**TEST GOTCHA:** the merged list sorts by `collection_position`, NOT `position` — any
seed that asserts order MUST set `collection_position` explicitly (else it's recency order).

**Player/highlight wiring:** the docked `.mini` waveform player (`MiniPlayer`) is now
**reading-screen only** (`isReadingRoute(pathname)` — `/snippets/<id>`, not new/edit); it
hides on tabs but playback state persists in the root `PlayerProvider`. Highlight CSS is
bound to the REAL contract — `.ssh-sentence.ssh-dim` (dim) + `[data-active-sentence="true"]`
(soft `--lamp` wash, **no box-shadow ring** — a ring reintroduces the flicker that
`sentence-highlight.spec` guards). See [[project-sentence-highlight]], [[project-audio-player]].

**Articles have NO in-app reader/TTS** (decided): an Article row opens its URL
(`window.open`) and has NO play-ring; only Passages get the play-ring + reading view.

**Inbox = `/shared`** unchanged backend; `SharedCard` restyled with inline ✕ Dismiss
(`card-menu-reject`, confirm-gated) + bronze "To collection" (`card-menu-accept`) — the
old ⋯ menu on shared cards is gone. No TTL anywhere. See [[project-sharing]].

Removed dead pre-redesign components: `ItemList/SnippetList/ItemCard/SnippetCard/CardThumbnail`
(superseded by `CollectionList`/`CollectionRow`).

**Post-ship polish (commit `7a56442`):** the page title is merged INTO the masthead as
"Atrium · {Section}" via `MastheadTitle` (client, `usePathname`-derived on tab screens;
explicit `section` prop on detail pages) — the in-content `rule-flourish` headings are gone,
and `AppHeader` takes `section` (not the old `center`). The wordmark is "Atrium" (not
"Reader"). Card rows are uniform height (`.card` is `align-items: stretch`); the Passage
play-ring is borderless at row-top, ⋯ at row-bottom; Article ⋯ centered; default thumbnails
are white/no-border. Settings labels are left-aligned with Save bottom-left per section.
**`src/components/ColorLab.tsx` is a THROWAWAY** floating palette tweaker mounted in the root
layout — remove it once the palette is finalised.
