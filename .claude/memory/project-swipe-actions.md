---
name: project-swipe-actions
description: "Context for the swipe-actions feature — archival_status model, gesture lib, DB seeding pattern"
metadata: 
  node_type: memory
  type: project
  originSessionId: 657bce9d-47fc-4eec-94c3-94c756392aca
---

`archival_status TEXT NOT NULL DEFAULT 'active' CHECK (archival_status IN ('active', 'archived', 'deleted'))` was added to the `items` table in migration `20240101000001_archival_status.sql`.

**Why:** User asked to generalize the boolean `is_archived` idea into a richer status enum that leaves room for future states (snoozed, etc.). Delete is now a soft-delete via this column.

**How to apply:** When touching delete/archive logic, prefer `updateItem(googleId, id, { archival_status: '...' })` over hard DELETE. `getItems()` already filters to `archival_status = 'active'` only.

**DB seeding in Playwright tests:** Use the local Supabase REST API directly (no Supabase JS client — it tries to open a WebSocket which fails on Node 20). Pattern is in `tests/integration/ui/swipe-actions.spec.ts` `reseedItems()`.

**Gesture library:** `@use-gesture/react` — `useDrag({ axis: 'x', filterTaps: true })`. THRESHOLD is 80px or flick velocity > 0.5.
