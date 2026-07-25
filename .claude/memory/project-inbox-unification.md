---
name: project-inbox-unification
description: "PR #242: inbox = REAL rows (archival_status 'inbox'); one CollectionRow/SnippetView everywhere with variant-only differences; /i/<short> recipient-only; archive To-Collection fixes; dedupe-on-save kept"
metadata: 
  node_type: memory
  type: project
  originSessionId: 71acb0c5-9ccf-4a7d-8962-8fa37314405d
---

Inbox unification (PR #242, owner-confirmed data-model revisit): a received share
MATERIALIZES immediately as a real recipient-owned snippet/item row —
`archival_status='inbox'` + `shared_by_user_id/_name` — linked via
`shares.inbox_snippet_id/inbox_item_id`. Shares table = pending/claim record +
`/i/<short>` deep-link id. Legacy received shares materialize LAZILY (idempotent)
on the first `getInboxEntries` read — no data migration needed at deploy.

**The unified-component pattern (reuse this for any new list/screen context):**
- `CollectionRow` renders Collection/Archive/Inbox; `variant` prop swaps ONLY the
  ⋯ menu actions + meta line (inbox: Save/Dismiss + "from {sender}" INSTEAD of
  time/host; archived: "To Collection"/Delete; active: Share/Archive/Delete +
  "· from {first}" APPENDED when shared_by_name). Inbox tab mounts neither
  Items/Snippets provider → `useItemsMaybe`/`useSnippetsMaybe` (null-safe hooks)
  + an `inboxActions` prop.
- `SnippetView` derives its variant from `snippet.archival_status` — NO prop:
  'inbox' → Save replaces Refine, trash=Dismiss, no Share/Edit/Download/Archive
  (`/api/inbox/action` resolves row→share server-side); 'archived' → To
  Collection replaces Refine, NO Archive icon (was the no-op bug); after
  Save/To-Collection the SAME screen re-renders as active via contentRefresh.
- Cross-list sync stays `snippet-events` (`notifySnippetRemoved`): SharedContext
  also subscribes so a reading-view Save/Dismiss drops the mounted Inbox row.

**Semantics:** Save = row→'active' at Collection top (position min-1 +
collection_position -epoch(now)), share→accepted; **dedupe-on-save KEPT** (an
identical active row — same body/url — discards the copy; sharing.spec pins it).
Dismiss = row→'deleted', share→rejected. TTS via the NORMAL snippet route
(verbatim copy = sender's cache hit); `/api/shares/[id]/tts` REMOVED.
`/i/<short>` is recipient-only (works before/after accept; dismissed = dead);
everyone else gets ONE indistinguishable "Passage not found" dialog
(ShareLinkNotFound + PostHog share.link_denied) — existence never leaks.

Relates to [[project-attribution-capture]] (capture + routes), supersedes the
swipe/inline-accept model in [[project-sharing]] / [[project-atrium-v2-redesign]].
