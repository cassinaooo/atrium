---
name: project-drag-reorder
description: Architecture and constraints for the drag-to-reorder feature
metadata: 
  node_type: memory
  type: project
  originSessionId: c057d55a-bb93-457a-8791-e93954dcc255
---

Drag-to-reorder is layered on top of the existing swipe gesture without touching ItemCard.

**Architecture:**
- `ItemList.tsx` owns all DnD logic via `@dnd-kit/core` + `@dnd-kit/sortable`
- `SortableItem` wrapper applies only `transform`/`transition` — no visual styling
- `ItemCard.tsx` is unchanged (hard visual constraint enforced by file isolation)
- `ItemsContext` exposes `reorderItem(id, prevPosition, nextPosition)` with optimistic update + rollback

**Gesture disambiguation:**
- Desktop: `PointerSensor` with `distance: 10` (immediate after 10px)
- Mobile: `TouchSensor` with `delay: 500, tolerance: 5` (long-press, avoids horizontal swipe)
- Swipe uses `@use-gesture/react` with `axis: "x"` — no conflict possible

**DB:** `position` float column with `between()` fractional indexing. `/api/items/reorder` POST already existed.

**Why:** User required zero visual change in idle state — drag handles, border changes, margin shifts, hover states all forbidden.

**How to apply:** If adding new list-level behavior, keep it in ItemList/context. If ItemCard must be touched, first check the visual regression baseline and run the snapshot test.
