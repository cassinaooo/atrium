---
name: project-restore-to-top
description: "Restoring from the archive moves the item/snippet to the TOP of the active list (reuses getTopPosition), not its stale pre-archive position"
metadata: 
  node_type: memory
  type: project
  originSessionId: 8f3791c0-8682-434b-8bd4-b00f965141ec
---

Restoring a link/snippet from the archive lands it at the **top** of the active
list, not wherever its old `position` would bury it. PR #98 (branch
`feature/restore-archive-to-top`).

**Where:** the PATCH routes (`src/app/api/items/[id]/route.ts`,
`src/app/api/snippets/[id]/route.ts`). When a PATCH sets `archival_status: "active"`
with no explicit `position`, the route sets `position = getTopPosition()` /
`getTopSnippetPosition()` (smallest − 1) — the SAME mechanism a freshly-saved link
or accepted share uses. It **persists** (a real `position` write), which the user
explicitly chose ("use existing reordering mechanism to put in first place"), not a
session-only overlay.

**How to apply:** active lists are ordered `position ASC` (smallest = top); `getItems`/
`getSnippets` filter `archival_status='active'`. `getTopSnippetPosition(googleId)` is the
exported googleId-keyed wrapper added next to the private `topSnippetPositionForUser`.
The legacy db helpers `unarchiveItem`/`unarchiveSnippet` were also updated to reposition
(they're unused server-side but kept honest). Related: [[project-swipe-actions]],
[[project-drag-reorder]].

**Local-stack gotcha hit while testing this:** on a fresh worker stack, `service_role`
lacked grants (42501) → `getItems` swallows the error and returns `[]` → the UI shows the
loading skeleton forever. `seed.sql` on this branch has NO grants; fix is
`GRANT ALL ON ALL TABLES IN SCHEMA public TO anon, authenticated, service_role;` against
the db container. See [[project-supabase-grants-regression]]. Also: starting a 5th full
Supabase stack OOM-kills the db container (exit 137) and the hash-derived port block can
collide with another worker's stack — pick a free 54xxx block in config.toml and start lean.
