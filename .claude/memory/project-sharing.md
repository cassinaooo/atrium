---
name: project-sharing
description: "User-to-user sharing (links/snippets via email) — shares table, claim-on-signup, Shared-with-me tab, long-press↔reorder coexistence, and the gotchas."
metadata: 
  node_type: memory
  type: project
  originSessionId: 96d1d1b1-c0b2-4869-9cc9-5e82518e5fa4
---

Share links/snippets with another user by email (PR #51 on `feature/sharing`).

**Data model — `shares` table (migration `20260601000000_shares.sql`).** A share is
a **one-time COPY**: the shared content is snapshotted into a `payload jsonb` column,
**no live sync** (sender edits/deletes never propagate). Columns:
`sender_user_id`, `sender_name` (attribution snapshot), `recipient_email` (stored
lowercased), `recipient_user_id` (NULL until claimed), `item_type` (link|snippet),
`payload`, `status` (pending|received|accepted|rejected). RLS = defence-in-depth
only (app uses the service role); real scoping is server-side by session
`google_id`, same posture as items/snippets.

**Lifecycle.** Recipient has an account → `received` (shows in their tab). No account
yet → `pending`. **Claim-on-signup:** refactored `auth.ts` signIn into
`src/lib/provision-user.ts` `provisionUser()` (upsert user + `claimPendingShares`),
which runs on EVERY sign-in (idempotent) so "signs up later" just works.
`received` → swipe-left `accepted` (materialize a real items/snippets row owned by
recipient) → swipe-right `rejected`.

**TTS cache hit is free** (the spec's hard requirement). Cache key is
`sha256(model+voice+spokenText)` (content-addressed, see [[vertex-tts]]). The share
payload copies `body_markdown`+`speech_text` **verbatim**, so an accepted snippet
copy yields the identical key → hits the sender's cached audio, no regen. Unit-tested
(`audioVersionForSnippet(snippet) === audioVersionForSnippet(buildSnippetPayload(snippet))`).
Snippet shares are also **playable in-tab before accepting**: `/api/shares/[id]/tts`
(recipient-scoped via `getShareForRecipient`, whole-snippet, reuses the same
cache/stream primitives — kept separate from the canonical snippet TTS route to
avoid disturbing its timing-instrumented logs). `/api/shares` attaches an
`audioVersion` to snippet shares so the client builds the `?v=` URL.

**[SUPERSEDED by [[project-ux-fixes]] / PR #76: Shared accept/reject moved off
swipe into the shared `CardActionsMenu` (⋯ → Move to Snippets/Links | Remove);
the swipe model below is historical.]**

**Swipe routing on the Shared tab is INVERTED vs the rest of the app.** Everywhere
else: left=delete, right=archive. The "Shared with me" tab (per product): **left =
accept/move into native tab, right = reject/delete.** `SharedCard` has its own swipe
handler — don't "fix" it to match the others.

**Long-press ↔ drag-reorder coexistence (`src/lib/use-long-press.ts`).** Long-press
opens the Share sheet (global `ShareProvider`/`ShareSheet` in root layout, like
PlayerProvider). The shipped dnd-kit reorder also uses a 500ms hold, so the hook
decides **on pointer-UP**: fire only if held ≥500ms AND the pointer never moved
beyond a **generous 14px tolerance** (user wanted clumsy-tolerant). Net: hold-still →
Share, hold-then-drag → reorder, flick → swipe. Handlers attach to the card's OUTER
container (events bubble) so they never clobber use-gesture's pointer handlers; a
`consumedRef` suppresses the trailing tap-to-open click.

**Snippet drag-reorder added** (`/api/snippets/reorder`, dnd-kit in `SnippetList`,
`reorderSnippet` in context) — it only existed for links before. Needed adding
`position` to `updateSnippet`'s whitelist.

**Profile / avatar (same PR).** Users can change their display name
(`/api/profile` GET+PATCH, `getUserProfile`/`updateUserName`, `/settings` page with
sections). The avatar (Google photo `<img>`, initials fallback) replaced the
"Sign out" text and opens a menu → Settings / Sign off. **The `no-user-avatar`
Playwright guard was DELETED** — re-introducing an avatar image is intentional now
(`img-src 'self' https:` already allows `googleusercontent.com`, no CSP change).
**"Shared by" attribution shows only the FIRST token** of the sender's chosen name
(`firstName()` in `src/lib/display-name.ts`).

**Gotcha — PostgREST `ilike` wildcards.** Recipient email lookup used `.ilike` where
`_`/`%` are wildcards, so `john_doe@x.com` could resolve to a *different* account.
Fixed with `escapeLikePattern()` (literal match, still case-insensitive). Watch for
this anywhere you `ilike` user-supplied strings.

Relates to [[project-snippets]], [[project-swipe-actions]], [[project-drag-reorder]],
[[audio-player]], [[feedback-shared-supabase]], [[tsc-before-push]].
