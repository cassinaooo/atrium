---
name: project-default-passage
description: "Onboarding passage seeded into a brand-new user's Collection on first sign-in"
metadata: 
  node_type: memory
  type: project
  originSessionId: 6035c4b5-cb43-4c4d-95d0-ed306b136466
---

PR #207 (feature/default-passage): a new user's home was blank until they saved
something; now `provisionUser` seeds an onboarding passage so the first screen is
useful + listenable.

- **Copy lives in ONE place:** `src/lib/default-passage.ts` `DEFAULT_PASSAGE` (a plain
  `NewSnippet` = title + `body_markdown`). Swapping the text is a one-line change there.
  Content pulled verbatim from prod snippet `092f50ad-e129-4e86-8f57-ed93de97ef6c`
  ("How to use the app") — pulled via the **Supabase MCP `execute_sql`** on project
  `guhxfxwgegasigjlqxwx` (Atrium's MCP is save-only, no fetch).
- **Screencaps (public/onboarding/*.png):** the 4 `{Screencap …}` placeholders are real
  iPhone-size captures (Save / editor / Refine / Revert, target control ringed bronze
  #a75e0c). **GOTCHA — standalone markdown images DON'T render in the reader:**
  `plan-reading.ts:79` drops a block with empty spoken text and the reader renders
  per-segment (`SnippetView.tsx` ~495; `renderedHtml` is only the zero-segment fallback).
  Fix: attach each `![](…)` to the END of its preceding paragraph (single `\n`, not a
  blank line) so it rides that paragraph's segment — image renders, stripped `<img>` adds
  nothing to TTS. Referenced via basePath path `/app/onboarding/x.png`; guarded by
  `tests/unit/default-passage.test.ts` (no `{…}` left + every asset exists).
- **Refine table rule (v4):** the default refine prompt had NO table rule → Gemini
  improvised `[table: …]`. Added rule 8 (TABLES) → header-style "Table: Shows …";
  bumped `REFINE_PROMPT_VERSION` v3→v4 + re-snapshot (`vitest -u`). Refine runs locally
  via **ADC on the GCE metadata server** (no GOOGLE_APPLICATION_CREDENTIALS_JSON needed;
  `refineMarkdown()` with no instructions = default prompt). See [[project-snippet-refine-llm]].
- **Seed hook:** `src/lib/provision-user.ts`. The users upsert now returns
  `(xmax = 0) as inserted` — the standard Postgres way to distinguish a fresh INSERT
  (first sign-in) from an UPDATE (returning login) in one query. Seeds via normal
  `createSnippet()` ONLY on the INSERT branch → idempotent (never re-added, so deleting
  it keeps a clean slate) + best-effort (`auth.seed_default_failed`, never blocks sign-in).
  It's a real row → renders in the [[project-instant-passage-overlay]] reader + plays via
  `/api/snippets/[id]/tts`.
- **v1 iteration (PR #211, feature/example-passage-v1):** grammar/typo pass + repaired
  the demo table (blank lines between rows → never rendered as a table) + **reframed all
  4 screencaps in Android phone chrome** (status bar + nav bar composited around each) so
  the figures stop blending into the prose. Renames: `save.png`→`home.png` (now the HOME
  screen with the **+ FAB** ringed, not the editor+Save); `editor.png` spotlights the
  **rich-editor shortcut dock** (`[data-testid="editor-dock"]`, only mounts while the
  textarea is focused — it's the mobile keyboard toolbar); `revert.png` drops the bogus
  " (refined)" title suffix. `## [proud]` heading is INTENTIONAL (prosody), keep it.
- **Screencap regeneration pipeline (no committed script — ad-hoc, delete after):** prod
  build + `DISABLE_AUTH` + seed `test-user` via `createSnippet` (throwaway vitest in
  tests/integration/db resolves `@/`+`.env.test`), Playwright at ~390px phone viewport.
  Per shot: goto the app screen, draw a **bronze ring** on the target
  (`box-shadow: 0 0 0 3px #fdfaf7, 0 0 0 6px #a75e0c, …` — paper gap + bronze halo, follows
  border-radius so it rings the round FAB too), then composite Android chrome by rendering
  `[status bar][<img> app screenshot][nav bar]` in a SECOND page and screenshotting that
  (no PIL/ImageMagick on this VM). For a full-width target (the dock) a ring reads as a
  faint line → add a dim **spotlight scrim** over the rest so the highlight is unambiguous.
  GOTCHAS: (1) do NOT set `el.style.position='relative'` in the ring helper — it clobbers
  the FAB/dock `position:fixed` and yanks them out of place; (2) the textarea's bronze
  **`outline`** (`textarea:focus-visible`) competes with the dock highlight — kill it with
  inline `outline:none`; (3) **`next start` serves `public/` from a build-time manifest**,
  so a newly-named asset (`home.png`) 404s until you `next build` again (the on-disk file +
  the unit test are fine; it's only the running prod server that's stale). QA every shot
  through `interpret-screenshot-with-gemini`, not Claude vision.
- **DISABLE_AUTH test users bypass `provisionUser`**, so the UI suite is unaffected and
  seed.sql was intentionally NOT changed (would add a passage to every test user → break
  count/empty-state specs). To screenshot the seeded home locally, seed test-user through
  `createSnippet` directly (a throwaway vitest in tests/integration/db resolves `@/` + reads
  `.env.test`), then screenshot on a **PROD build** (dev `pg.ts` toISOString 500s snippet
  routes once a row exists). Tests: api/provision-user (mocked) + real-DB db/default-passage.
