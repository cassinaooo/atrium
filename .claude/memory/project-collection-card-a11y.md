---
name: project-collection-card-a11y
description: Collection cards are ONE screen-reader stop; how/why + the web-no-TalkBack-custom-actions constraint
metadata: 
  node_type: memory
  type: project
  originSessionId: d2e855aa-0cba-4ba5-9f7f-d94b20c46d5a
---

PR #191 (`feature/a11y-ux-feedback`, from a TalkBack UX walkthrough — Gemini-transcribed) made each Collection card a **single screen-reader stop**. Before: 4 stops per card (the decorative ¶/▢ glyph read as "paragraph mark", the title `role=link`, the "Listen" chip, the "More actions" button) + TalkBack read inline styling ("21 pixels color brown").

**Pattern (src/components/CollectionRow.tsx):**
- Card body stays `role="link" tabIndex=0` with ONE computed name from the pure `src/lib/card-a11y.ts` `cardAccessibleName(entry)` → `"Passage: {title}. {N} minute listen."` / `"Article: {title}. {host}."`. Do NOT bake in "double tap" — TalkBack appends the gesture from the role. Primary activation opens the passage (or the article URL).
- `aria-hidden` the decoratives: ¶/▢ `.thumb-glyph`, `.dot`, `.card-title`, `.card-meta` (the name carries them, so TalkBack stops descending + reading formatting).
- The "Listen" `.play-chip` and — **for an active passage only** — the `CardActionsMenu` are pointer-only: `aria-hidden` + `tabIndex=-1` (CardActionsMenu got a `presentational` prop that sets both, gated `presentational={!isArticle}`). A passage's Share/Archive/Delete live in the reading view the card opens (`SnippetView.tsx` ~1516). An **Article** (external URL) and **archived** rows KEEP the menu reachable to AT — no in-app action surface. NOTE: making links atomic too was tried (2nd round) and **REVERTED** — owner agreed it would strip Share/Archive/Delete from SR users entirely (a link has nowhere else to reach them). A link needs an accessible actions surface before it can be atomic.
- **Avatar/user-menu REMOVED app-wide (2nd round).** The tester wanted it dropped (verbatim: "drop this avatar… settings menu is accessible directly here [bottom-nav tab]… doesn't make sense to have this interaction at all"). Deleted `UserMenu.tsx` + `ProfileProvider.tsx` (only fed the avatar); removed from `AppHeader` AND `ReaderHeader`; `signOutAction` (`src/app/actions/auth-actions.ts`) now drives a **Sign off** button that is the LAST item in Settings (`settings-signout`, `.setting-signout` danger style). `avatarInitial` still used by ShareSheet (kept). Deleted `avatar-stable.spec.ts`.

**Key constraint (don't try to "add TalkBack actions" on web):** Android TalkBack's native custom-actions menu has **NO web/ARIA equivalent** (`aria-actions` doesn't exist; verified). So "one atomic card + its actions" on web = one stop that opens a screen hosting the actions, NOT custom actions on the card.

**Gotchas:** The `collection-list` testid renders ONLY on a POPULATED list — the empty state (`.empty`, "Your collection is empty") has no testid, and the loading state is `ListSkeleton`. A spec that `goto("/app")` then waits for `collection-list` will TIME OUT for a worker whose collection wasn't seeded (bit me in CI on the settings-nav test whose beforeEach only set a name) — seed an item, or wait for something always-present (the bottom-nav `tab-*`, the FAB). Playwright `getByRole(name)` is SUBSTRING by default — `name:"Listen"` matches the card's "…minute **listen**." name, use `exact:true`. `aria-hidden` on a node removes it from `getByRole` results but NOT from `getByText`/`toBeVisible`/`.click()` (pointer actionability ignores aria-hidden), so pointer specs (sharing/card-actions on passage cards) still pass. Assert SR semantics with `locator.ariaSnapshot()`. Also updated docs/accessibility-audit.md finding #4 (RESOLVED) — see [[project-accessibility-audit]]. Masthead + avatar also fixed same PR (aria-hidden `MastheadTitle` chrome so the per-tab sr-only `<h1>` isn't double-announced; avatar name → "Account menu for {name}").
