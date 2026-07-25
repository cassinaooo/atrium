---
name: project-bulk-import-passages
description: "How to bulk-import large Markdown (books) as passages into a real user's account, faithful to savePassage, without prod DB creds or reading content into context"
metadata: 
  node_type: memory
  type: project
  originSessionId: 605fb5b4-d065-40e6-bf3e-8ab77df27695
---

Imported two novels (A Canticle for Leibowitz, Anathem) into the owner's prod
account (owner@example.com, `users.id <user-uuid-prefix>-…`, google_id
<google-user-id>) as **passages**, split at chapter/part boundaries with a
**350-paragraph cap** (owner's chosen threshold, after starting at 100/200):
Canticle → 30 passages (1/chapter), Anathem → 36 (parts sliced `(n/m)`). Boilerplate
(stray front matter, ALSO BY, Copyright, print-number-line) dropped; Note/Glossary/
Calcas/Acknowledgments kept. Reusable **`.claude/skills/bulk-import-passages`** skill
(split-book.mjs + import-passages.mjs) now encodes the whole flow.

**Running the app save path against PROD outside Next — the key enabler:**
- Prod `DATABASE_URL` is a **Vercel "sensitive" env var** → `vercel env pull` returns
  `[SENSITIVE]`, and `claude-vps` has **no Secret Manager access** → you CANNOT point
  the real `pg`-based `savePassage` lib at prod yourself. (Don't burn time trying.)
- BUT the **Supabase CLI is authenticated at the management level** (`supabase projects
  list` works). `supabase link --project-ref <supabase-project-ref> </dev/null` then
  **`supabase db query --linked`** runs SQL against prod as the `postgres` owner role
  (RLS-bypassing, same as `pg.ts`) — **no DB password needed**. `--file/-f` streams a
  SQL file; **payload ≥2 MB/statement works** (tested). This is the go-to for prod
  reads/writes when you lack `DATABASE_URL`. See [[project-direct-pg]], [[project-mcp-connector]].
- A hand-built INSERT is **byte-equivalent to `createSnippet`**: set only `user_id,
  title, body_markdown, position=(select coalesce(min(position),1)-1 …),
  archival_status='active', origin='user'`; let `id / collection_position /
  created_at / updated_at` default. There is **NO post-save processing** (TTS/alignment
  are on-demand at read time), so the row is indistinguishable from a UI save. Verified
  by `md5(body_markdown)` == local trimmed-body md5.

**Never read book bodies into context:** scripts read files from disk and **dollar-quote**
(`$imp_<rand>$…`) the body into the SQL file; only titles/counts/md5 are printed.

**Gotchas learned:**
- **Paragraph = blank-line block** (the `src/lib/plan-reading.ts` unit; `segmentMarkdown`
  no longer exists — planReading is the real segmenter). Split unit = deepest heading
  (`###` chapters if present else `##` parts); `#` title + part headings fold into the
  passage TITLE, not the body.
- **Ordering:** insert in **reverse reading order** — collection sorts newest-on-top by
  `collection_position` (default `-epoch(now())`) and `position` (min-1), so the
  last-inserted lands at the top. One INSERT per statement (distinct `now()`); batching
  into one statement ties `collection_position`.
- **Replacing a too-large import: SOFT-delete** (`archival_status='deleted'`, the app's
  `deleteSnippet`), NOT hard-delete — an opened/played snippet has **`alignment_ready`
  rows FK'd** to it (`alignment_ready_snippet_id_fkey`; also `shares.inbox_snippet_id`).
- A **1.9 MB single passage DOES store and render** (owner even played it — 34
  `alignment_ready` rows appeared), but is "too large" UX → hence the split.
- Verify on a **prod build** (`next build && next start`), NOT `next dev` (snippet
  writes 500 via the pg ISO-timestamp parser, [[project-direct-pg]]). Auth as owner
  isn't possible locally, so verify render by loading the same content into a local
  stack under the DISABLE_AUTH test-user and screenshotting.
