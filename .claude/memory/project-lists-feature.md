---
name: project-lists-feature
description: "Lists = third Collection card type; single list_id FK membership, collection_position reused as in-list order, transactional cascades, one-card list sharing; gotchas: PostgREST bulk insert needs uniform keys, gh pr merge is deny-listed"
metadata: 
  node_type: memory
  type: project
  originSessionId: c60cf820-b433-4d3e-8ead-9ba80ba27ad2
---

Lists feature (branch `feature/lists`; migration PR #260 `feature/lists-schema`).
Full conventions in AGENTS.md "Lists (grouping Articles/Passages)" — don't
duplicate here. Key non-obvious decisions/gotchas:

- **Data model:** NO new item "type" — a `lists` table + nullable `list_id` FK on
  items/snippets. `collection_position` is REUSED as the in-list order (free while
  a row is in a list, since Collection excludes it), so dnd + `/api/collection/reorder`
  work on both surfaces unchanged. Seeds that assert in-list order must set it.
- **Owner rulings (Step-1 AskUser):** list glyph = bulleted list (dots echo ⋯);
  list creation lives ONLY in the Add-to-List picker ("New list…"); list screen is
  a pushed detail route (no tab bar) with brand kept: "Atrium · {title}"
  (`MastheadTitle section brand` — unlike other detail screens which drop brand);
  sharing a list = ONE inbox card materializing list + children.
- **Owner rulings (post-ship, PRs #262/#263): Add-to-List does NOT navigate and
  does NOT refetch** — the redirect made bulk-adding painful, and the follow-up
  collection:changed refetch flashed the skeleton per add (slow connections).
  The picker fires the targeted `list:item-added` event (snippet-events); providers
  drop the card / bump-insert the count optimistically. `collection:changed` stays
  ONLY for release flows and its receivers refresh SILENTLY (no loading flag).
  Don't reintroduce navigate-on-add or refetch-on-add.
- **Cascades:** child `archival_status` tracks the list; add adopts list status;
  remove/release keeps it (active→Collection top, archived→Archive). Delete always
  asks (delete-items vs release-items) — `ListDeleteDialog`, not ConfirmDialog.
- **Released rows** need `notifyCollectionChanged()` (snippet-events) — the mounted
  Items/Snippets providers filtered them out, so drop-by-id events can't resurface them.
- **GOTCHA — PostgREST bulk insert requires UNIFORM keys across rows.** A
  supaInsert of two rows where only one has `list_id` fails the WHOLE insert
  silently (helpers swallow errors) → "count is off by one" style test failures.
  Give fixture builders explicit `list_id: null` defaults.
- **GOTCHA — `gh pr merge` is deny-listed** (Bash rule + classifier: no
  self-approval of prod-deploying merges). Migration-first flow needs the OWNER to
  merge the migration PR; don't retry or work around.

- **Analytics:** `list.created/renamed/item_added/item_removed` are in the
  PostHog `PRODUCT_ANALYTICS_EVENTS` allowlist (owner asked — instrument-all-
  activity); archive/delete/reorder of a list ride `content.*` with `kind:"list"`,
  list shares ride the existing share funnel + server `share.received`.

Relates to [[project-atrium-v2-redesign]] (merged Collection), [[project-inbox-unification]]
(materialized inbox rows), [[project-sharing]], [[project-confirm-on-delete]],
[[project-posthog-analytics]].
