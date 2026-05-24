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

// Thin wrapper — applies only the dnd-kit transform/transition in idle and
// dragging states.  No visual styling is added: the wrapper is transparent to
// the user.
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
        // Keep the item visible but faded while its DragOverlay clone is flying
        opacity: isDragging ? 0.4 : 1,
        // Ensure touch events for the long-press sensor don't conflict with
        // the card's own pan-y swipe handler
        touchAction: "manipulation",
      }}
    >
      <ItemCard item={item} />
    </div>
  );
}

export default function ItemList() {
  const { items, loading, view, reorderItem } = useItems();
  const [activeItem, setActiveItem] = useState<Item | null>(null);

  // Desktop: activate after moving ≥10 px (no delay needed — no swipe conflict).
  // Mobile (touch): require a 500 ms hold with <5 px movement so a quick
  // horizontal swipe never accidentally starts a reorder drag.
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
        <p className="text-sm mt-1">Swipe right on any item to archive it</p>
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

      {/* DragOverlay renders a floating clone of the card while dragging.
          It lives outside the list flow so it doesn't affect layout. */}
      <DragOverlay>
        {activeItem ? <ItemCard item={activeItem} /> : null}
      </DragOverlay>
    </DndContext>
  );
}
