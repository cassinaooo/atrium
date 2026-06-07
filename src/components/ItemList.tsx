"use client";

import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useState } from "react";
import { useItems } from "@/context/ItemsContext";
import ItemCard from "./ItemCard";
import type { Item } from "@/lib/db";

// Thin wrapper — applies only the dnd-kit transform/transition. While this item
// is the one being dragged we HIDE it (opacity 0) and render the held card in a
// DragOverlay instead: the overlay keeps the card at its real (held) size as it
// moves, while the list reflows to open a gap at the drop slot. So there's no
// faded "ghost" left behind and the held card never resizes to the slot it's
// hovering.
function SortableItem({ item }: { item: Item }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: item.id });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0 : 1,
        // manipulation (not pan-y): lets the touch hold-sensor start a vertical
        // reorder drag instead of the browser claiming the gesture as a scroll.
        touchAction: "manipulation",
        // Suppress the iOS long-press text selection / callout so a hold starts
        // the reorder drag instead of selecting the card's text.
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
      }}
    >
      <ItemCard item={item} />
    </div>
  );
}

export default function ItemList() {
  const { items, loading, view, reorderItem } = useItems();
  const [activeItem, setActiveItem] = useState<Item | null>(null);

  // Desktop: activate after moving ≥10 px. Mobile (touch): require a 500 ms
  // hold with <5 px movement — a hold is now reorder-only (no long-press share),
  // so this is the sole hold gesture and a quick tap still opens the card.
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 10 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 500, tolerance: 5 },
    })
  );

  function handleDragStart({ active }: DragStartEvent) {
    setActiveItem(items.find((i) => i.id === active.id) ?? null);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveItem(null);
    if (!over || active.id === over.id) return;

    const draggedId = active.id as string;
    const overId = over.id as string;

    const overIdx = items.findIndex((i) => i.id === overId);
    const draggedIdx = items.findIndex((i) => i.id === draggedId);
    if (overIdx === -1 || draggedIdx === -1) return;

    // Determine the positions that bracket the drop slot
    const movingDown = draggedIdx < overIdx;
    const prevItem = movingDown ? items[overIdx] : items[overIdx - 1];
    const nextItem = movingDown ? items[overIdx + 1] : items[overIdx];

    const prevPosition = prevItem?.position ?? null;
    const nextPosition = nextItem?.position ?? null;

    reorderItem(draggedId, prevPosition, nextPosition);
  }

  if (loading) {
    return (
      <div className="flex flex-col gap-3 p-4">
        {[...Array(4)].map((_, i) => (
          <div key={i} className="h-20 rounded-xl bg-gray-100 animate-pulse" />
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return view === "archived" ? (
      <div className="flex flex-col items-center justify-center py-24 text-gray-400">
        <p className="text-4xl mb-4">📭</p>
        <p className="text-lg font-medium">Nothing archived yet</p>
        <p className="text-sm mt-1">Use a card&apos;s ⋯ menu to archive it</p>
      </div>
    ) : (
      <div className="flex flex-col items-center justify-center py-24 text-gray-400">
        <p className="text-4xl mb-4">📚</p>
        <p className="text-lg font-medium">Nothing saved yet</p>
        <p className="text-sm mt-1">Paste a URL above to get started</p>
      </div>
    );
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      <SortableContext items={items.map((i) => i.id)} strategy={verticalListSortingStrategy}>
        <div className="flex flex-col gap-3 p-4">
          {items.map((item) => (
            <SortableItem key={item.id} item={item} />
          ))}
        </div>
      </SortableContext>

      {/* The held card, at its real size, following the pointer. The source row
          above is hidden (opacity 0) so there's no ghost — just this card and
          the gap that opens at the drop slot. */}
      <DragOverlay>
        {activeItem ? <ItemCard item={activeItem} /> : null}
      </DragOverlay>
    </DndContext>
  );
}
