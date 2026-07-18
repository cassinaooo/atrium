---
name: bulk-import-passages
description: Bulk-import large Markdown (books, long documents) into one user's Atrium account as passages, split at chapter/part boundaries under a paragraph cap. Use when asked to "import a book", "load a long document as passages", "split this markdown into passages", or add lots of reading content to a real account without pasting it through the app UI. Writes rows byte-faithful to savePassage/createSnippet via the Supabase Management API (no prod DB password needed) so large content never passes through Next (which 500s on snippet writes under `next dev`) or through the model's context.
---

# Bulk-import passages

Import one or more large Markdown files into a single user's account as **passages
(snippets)**, faithful to the app save path `savePassage` → `createSnippet`
(`src/lib/save-content.ts`, `src/lib/snippets-db.ts`), splitting each document at
its natural chapter/part headings with a hard **paragraph cap** so no single passage
is unwieldy for the reader/TTS.

**Never read the document body into your own context** — the scripts read files from
disk and stream the text into a dollar-quoted SQL file. You only ever see titles,
counts, and md5s.

## Why the Management API (not the real `savePassage` lib, not the UI)

- The prod `DATABASE_URL` is a **Vercel "sensitive" env var** — `vercel env pull`
  returns `[SENSITIVE]`, and `claude-vps` has no Secret Manager access — so you can't
  point the real `pg`-based lib at prod yourself.
- The **Supabase CLI is authenticated at the management level**, so
  `supabase db query --linked` runs SQL against prod as the `postgres` owner role
  (same role the app's `pg.ts` uses, bypasses RLS) — **no DB password needed**.
- A hand-built INSERT is byte-equivalent to `createSnippet`: it sets only
  `user_id, title, body_markdown, position=(min-1), archival_status='active',
  origin='user'` and lets `id / collection_position / created_at / updated_at` take
  their DB defaults. There is **no post-save processing** (TTS/alignment are on-demand
  at read time), so the row is indistinguishable from a normal save.

## Steps

1. **Link + resolve the user** (once):
   ```bash
   supabase link --project-ref <ref> </dev/null      # management-API auth, no password
   supabase db query --linked "select id, google_id, email from users where email='<owner>'"
   ```
   Use the returned **`users.id`** (a uuid) as the `<uid>` below — the INSERT keys on
   `snippets.user_id`, not `google_id`.

2. **Split each book into passage bodies + a manifest** (metadata only to stdout):
   ```bash
   node scripts/split-book.mjs <file.md> "<Book Title>" --cap 350 --drop-boilerplate --emit <dir>
   ```
   - `--cap N` = max **paragraphs** (blank-line blocks, the `plan-reading.ts` unit) per
     passage. Chapters/parts over the cap split into balanced `(1/2)`, `(2/3)` pieces.
   - `--drop-boilerplate` drops stray front matter, `ALSO BY …`, `Copyright`, and a
     trailing print-number-line; keeps Note/Glossary/Calcas/Acknowledgments/chapters.
   - Unit = the deepest heading level (`###` chapters if present, else `##` parts). The
     `#` title and higher-than-unit part headings are folded into passage **titles**
     (`Book — Part · Chapter (n/m)`), not bodies.
   - Emits `<dir>/<slug>-NNN.md` bodies + `<dir>/<slug>-manifest.json`. Inspect the
     manifest (passage count, max paragraphs) and confirm the shape before writing.

3. **Verify coverage** (no paragraphs lost beyond intentional drops): compare the sum
   of imported body blocks to source blocks minus (title + part headings + dropped
   boilerplate). See the snippet in the task notes; expect an exact accounting.

4. **Import**, faithful + ordered (one INSERT per statement, in **reverse** reading
   order so the newest-on-top collection reads top-to-bottom):
   ```bash
   node scripts/import-passages.mjs <uid> linked \
     <dir>:<slug>-manifest.json  [<dir2>:<slug2>-manifest.json ...]
   ```
   Books are placed in the order given (first book ends up at the top of the
   collection). Use `local` instead of `linked` to dry-run against a local stack.

5. **Verify prod**: active count delta, top-of-collection titles in reading order,
   `origin='user'`, and spot-check `md5(body_markdown)` against the local trimmed body
   files.

## Replacing an earlier import

If a too-large whole-file passage was already imported, **soft-delete** it
(`update snippets set archival_status='deleted' …`) — the app's `deleteSnippet` path.
Do NOT hard-delete: an opened/played snippet has `alignment_ready` rows FK'd to it.

## Gotchas

- **Management-API payload limit** is generous (≥2 MB/statement tested) but finite —
  the split keeps each statement well under it. A whole 1.9 MB book fits in one
  statement, but don't rely on that for arbitrarily large files.
- **Dollar-quoting**: bodies go in as `$imp_<rand>$…$imp_<rand>$`; the scripts pick a
  tag not present in the text. Never build the literal by hand.
- **Ordering** relies on distinct `now()` per statement (each `supabase db query` is a
  separate txn) for `collection_position`, and cascading `min(position)-1` for
  `position`. Batching all INSERTs into one statement would tie `collection_position`.
- **Don't validate saves under `next dev`** — snippet writes 500 there (the `pg.ts`
  ISO timestamp parser). Screenshot/verify on a prod build (`next build && next start`).
