"use client";

import {
  DndContext,
  DragOverlay,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import { useItems } from "@/context/ItemsContext";
import { useSnippets } from "@/context/SnippetsContext";
import { useLists } from "@/context/ListsContext";
import { mergeCollection, bracketFor, type CollectionEntry } from "@/lib/collection";
import CollectionRow from "./CollectionRow";
import { ListSkeleton } from "./skeletons";

// Thin dnd-kit wrapper — applies only the transform/transition and hides the
// dragged row (the held card rides in a DragOverlay so it keeps its real size).
// Hold-to-reorder (touch) + ≥10px drag (mouse); a quick tap still opens the row.
function SortableRow({ entry }: { entry: CollectionEntry }) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: entry.id });
  return (
    // Only `listeners` (pointer/touch drag) are spread — NOT `attributes`, which
    // add `role="button"` + `tabIndex` for keyboard drag-and-drop. There's no
    // KeyboardSensor configured, so those add nothing functional but DO wrap the
    // card's own focusable controls in a focusable ancestor (a WCAG 4.1.2
    // nested-interactive violation). Dropping them leaves pointer reorder intact.
    <div
      ref={setNodeRef}
      {...listeners}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0 : 1,
        touchAction: "manipulation",
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
      }}
    >
      <CollectionRow entry={entry} />
    </div>
  );
}

// The merged Collection: links (Articles) + snippets (Passages) + Lists in ONE
// hairline-separated list, ordered by the unified collection_position. Drag
// reorders ACROSS types — the dragged row's new neighbours (any type) bracket
// its new collection_position via the cross-type endpoint. See src/lib/collection.ts.
export default function CollectionList() {
  const items = useItems();
  const snippets = useSnippets();
  const lists = useLists();
  const entries = mergeCollection(items.items, snippets.snippets, lists.lists);
  const [activeId, setActiveId] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 10 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 500, tolerance: 5 } })
  );

  function handleDragStart({ active }: DragStartEvent) {
    setActiveId(active.id as string);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveId(null);
    if (!over || active.id === over.id) return;
    const from = entries.findIndex((e) => e.id === active.id);
    const to = entries.findIndex((e) => e.id === over.id);
    if (from === -1 || to === -1) return;

    const finalOrder = arrayMove(entries, from, to);
    const { prev, next } = bracketFor(finalOrder, active.id as string);
    const dragged = entries[from];
    if (dragged.kind === "article") items.reorderInCollection(dragged.id, prev, next);
    else if (dragged.kind === "passage") snippets.reorderInCollection(dragged.id, prev, next);
    else lists.reorderInCollection(dragged.id, prev, next);
  }

  if (items.loading || snippets.loading || lists.loading) {
    return <ListSkeleton />;
  }

  if (entries.length === 0) {
    return (
      <div className="empty">
        <div className="glyph">▢</div>
        <p style={{ marginTop: 10 }}>Your collection is empty. Paste a link above, or write a passage.</p>
      </div>
    );
  }

  const activeEntry = activeId ? entries.find((e) => e.id === activeId) ?? null : null;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={entries.map((e) => e.id)} strategy={verticalListSortingStrategy}>
        <div className="list" data-testid="collection-list">
          {entries.map((entry) => (
            <SortableRow key={entry.id} entry={entry} />
          ))}
        </div>
      </SortableContext>
      <DragOverlay>{activeEntry ? <CollectionRow entry={activeEntry} /> : null}</DragOverlay>
    </DndContext>
  );
}
