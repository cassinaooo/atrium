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
import Link from "next/link";
import { useSnippets } from "@/context/SnippetsContext";
import { usePlayer } from "@/context/PlayerProvider";
import { snippetToTrack } from "@/lib/snippet-audio";
import type { Snippet } from "@/lib/snippets-db";
import SnippetCard from "./SnippetCard";

// Floating action button — opens the blank new-snippet editor. Lifts above the
// MiniPlayer when a queue is active so the two don't overlap.
function NewSnippetFab({ raised }: { raised: boolean }) {
  return (
    <Link
      href="/snippets/new"
      data-testid="new-snippet-fab"
      aria-label="New snippet"
      className={`fixed right-6 z-50 flex h-14 w-14 items-center justify-center rounded-full bg-blue-600 text-3xl leading-none text-white shadow-lg active:bg-blue-700 ${
        raised ? "bottom-28" : "bottom-6"
      }`}
    >
      <span className="-mt-1">+</span>
    </Link>
  );
}

// dnd-kit wrapper. The dragged item is hidden (opacity 0) and re-rendered in a
// DragOverlay at its real held size; the list reflows to open a gap. No ghost,
// and the held card never resizes to the slot it hovers (same as ItemList).
function SortableSnippet({ snippet }: { snippet: Snippet }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: snippet.id });

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0 : 1,
        // manipulation (not pan-y): the touch hold-sensor can start a vertical
        // reorder drag instead of the browser scrolling.
        touchAction: "manipulation",
        // Suppress the iOS long-press text selection / callout so a hold starts
        // the reorder drag instead of selecting text.
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
      }}
    >
      <SnippetCard snippet={snippet} />
    </div>
  );
}

export default function SnippetList() {
  const { snippets, loading, reorderSnippet } = useSnippets();
  const { playQueue, state } = usePlayer();
  const playerActive = state.tracks.length > 0;
  const [activeSnippet, setActiveSnippet] = useState<Snippet | null>(null);

  // Desktop: activate after 10px. Mobile: 500ms hold with <5px movement (hold
  // is reorder-only now; matches ItemList).
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 10 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 500, tolerance: 5 } })
  );

  function handleDragStart({ active }: DragStartEvent) {
    setActiveSnippet(snippets.find((s) => s.id === active.id) ?? null);
  }

  function handleDragEnd({ active, over }: DragEndEvent) {
    setActiveSnippet(null);
    if (!over || active.id === over.id) return;

    const overIdx = snippets.findIndex((s) => s.id === over.id);
    const draggedIdx = snippets.findIndex((s) => s.id === active.id);
    if (overIdx === -1 || draggedIdx === -1) return;

    const movingDown = draggedIdx < overIdx;
    const prevItem = movingDown ? snippets[overIdx] : snippets[overIdx - 1];
    const nextItem = movingDown ? snippets[overIdx + 1] : snippets[overIdx];

    reorderSnippet(
      active.id as string,
      prevItem?.position ?? null,
      nextItem?.position ?? null
    );
  }

  return (
    <>
      <div className="flex-1 max-w-2xl w-full mx-auto">
        {loading ? (
          <div className="flex flex-col gap-3 p-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="h-24 rounded-xl bg-gray-100 animate-pulse" />
            ))}
          </div>
        ) : snippets.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-24 text-gray-400">
            <p className="text-4xl mb-4">✍️</p>
            <p className="text-lg font-medium">No snippets yet</p>
            <p className="text-sm mt-1">Tap + to paste or type one</p>
          </div>
        ) : (
          <div className="flex flex-col gap-3 p-4">
            <button
              type="button"
              data-testid="listen-to-all"
              onClick={() => playQueue(snippets.map(snippetToTrack), 0)}
              className="self-start rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700"
            >
              ▶ Listen to all
            </button>
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            >
              <SortableContext
                items={snippets.map((s) => s.id)}
                strategy={verticalListSortingStrategy}
              >
                <div className="flex flex-col gap-3">
                  {snippets.map((s) => (
                    <SortableSnippet key={s.id} snippet={s} />
                  ))}
                </div>
              </SortableContext>
              <DragOverlay>
                {activeSnippet ? <SnippetCard snippet={activeSnippet} /> : null}
              </DragOverlay>
            </DndContext>
          </div>
        )}
      </div>
      <NewSnippetFab raised={playerActive} />
    </>
  );
}
