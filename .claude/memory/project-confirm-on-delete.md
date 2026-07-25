---
name: project-confirm-on-delete
description: "Delete confirmation: ConfirmProvider/useConfirm seam gates all irreversible removals (PR #97); archive stays one-tap; deletes are soft-deletes"
metadata: 
  node_type: memory
  type: project
  originSessionId: ef3a54eb-85c8-41db-b75c-febb6db0cdff
---

Deleting now requires confirmation (PR #97, branch `feature/confirm-on-delete`).

**The seam:** `src/context/ConfirmProvider.tsx` (in the root layout, an ancestor
of the per-page `ItemsProvider`/`SnippetsProvider`/`SharedProvider`) exposes
`useConfirm()` → `confirm(opts): Promise<boolean>`, rendering a centered
`role="alertdialog"` `src/components/ConfirmDialog.tsx`. Pattern at call sites:
`if (!(await confirm({title, message, confirmLabel}))) return;` before the
destructive call. Cancel is the focused/default target; backdrop-tap + Escape
cancel. Reuse it for any future destructive action — don't roll a bespoke prompt.

**Gated sites (all 4 irreversible removals):** `ItemsContext.removeItem`,
`SnippetsContext.removeSnippet`, `SnippetView.remove()` (its own fetch, not via
context), `SharedContext.rejectShare` (reject discards a one-time shared copy).
**Archive is deliberately NOT gated** — it's reversible from the Archive tab.
Accept-share is not gated either.

**Gotcha for tests:** the DELETE endpoints are **soft-deletes** — `deleteItem`/
`deleteSnippet` set `archival_status='deleted'`, the row stays. So a delete test
must assert `archival_status==='deleted'` (or query `archival_status=eq.deleted`),
NOT row-count===0. See `tests/integration/ui/{card-actions,snippet-action-icons,
sharing}.spec.ts` for the confirm/cancel coverage. Relates to [[project-swipe-actions]].
