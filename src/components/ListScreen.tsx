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
import { useCallback, useEffect, useState } from "react";
import type { Item } from "@/lib/db";
import type { Snippet } from "@/lib/snippets-db";
import type { List } from "@/lib/lists-db";
import { mergeCollection, bracketFor, type CollectionEntry } from "@/lib/collection";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { notifyCollectionChanged, onSnippetRemoved } from "@/lib/snippet-events";
import BackButton from "./BackButton";
import MastheadTitle from "./MastheadTitle";
import CollectionRow from "./CollectionRow";
import ListRenameDialog from "./ListRenameDialog";
import { ListSkeleton } from "./skeletons";
import { Pencil } from "./atrium-icons";

function SortableRow({ entry, onRemove }: { entry: CollectionEntry; onRemove: () => void }) {
  const { listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: entry.id });
  return (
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
      <CollectionRow entry={entry} variant="list" listActions={{ onRemove }} />
    </div>
  );
}

// The list DETAIL screen: the same card list as Home (reorder included, same
// dnd wiring as CollectionList), pushed as a detail route — back chevron +
// "Atrium · {list title}" masthead, no bottom tab bar, and the compose FAB
// replaced by a pencil that opens the rename dialog. Owns its own fetch
// (GET /api/lists/[id]) instead of the Items/Snippets providers: the rows it
// shows are exactly the ones those providers filter OUT.
export default function ListScreen({ initialList }: { initialList: List }) {
  const [list, setList] = useState<List>(initialList);
  const [items, setItems] = useState<Item[]>([]);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [loading, setLoading] = useState(true);
  const [renaming, setRenaming] = useState(false);
  const [activeId, setActiveId] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(`/api/lists/${initialList.id}`);
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            setList(data.list);
            setItems(data.items);
            setSnippets(data.snippets);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [initialList.id]);

  // The reading overlay removes a passage from this list (Remove from list) —
  // drop the row here too so the backed-out screen is in sync.
  useEffect(() => onSnippetRemoved((id) => setSnippets((prev) => prev.filter((s) => s.id !== id))), []);

  const entries = mergeCollection(items, snippets);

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

    // In-list rows are ordered by the SAME collection_position key the merged
    // Collection uses (unused there while the row is in a list), so the
    // cross-type endpoint reorders here unchanged. Optimistic local write; the
    // server value syncs back on success.
    void (async () => {
      const optimistic = prev === null && next === null ? 0 : prev === null ? next! - 1 : next === null ? prev + 1 : (prev + next) / 2;
      const apply = (pos: number) => {
        if (dragged.kind === "article") {
          setItems((cur) => cur.map((i) => (i.id === dragged.id ? { ...i, collection_position: pos } : i)));
        } else if (dragged.kind === "passage") {
          setSnippets((cur) => cur.map((s) => (s.id === dragged.id ? { ...s, collection_position: pos } : s)));
        }
      };
      apply(optimistic);
      try {
        const res = await apiFetch("/api/collection/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: dragged.id,
            type: dragged.kind,
            prevPosition: prev,
            nextPosition: next,
          }),
        });
        if (!res.ok) throw new Error("reorder failed");
        const { collection_position } = await res.json();
        apply(collection_position);
        trackEvent("content.reordered", { kind: dragged.kind, in_list: true });
      } catch {
        // Refetch on failure — simpler than snapshot/rollback across two arrays.
        const res = await apiFetch(`/api/lists/${list.id}`);
        if (res.ok) {
          const data = await res.json();
          setItems(data.items);
          setSnippets(data.snippets);
        }
      }
    })();
  }

  const removeEntry = useCallback(
    (entry: CollectionEntry) => {
      void (async () => {
        if (entry.kind === "article") setItems((prev) => prev.filter((i) => i.id !== entry.id));
        else if (entry.kind === "passage") setSnippets((prev) => prev.filter((s) => s.id !== entry.id));
        await apiFetch(
          `/api/lists/${list.id}/entries?type=${entry.kind}&id=${entry.id}`,
          { method: "DELETE" }
        );
        trackEvent("list.item_removed", { kind: entry.kind });
        // The released row reappears in the Collection/Archive under this
        // pushed screen — providers refetch on this signal.
        notifyCollectionChanged();
      })();
    },
    [list.id]
  );

  const rename = useCallback(
    (title: string) => {
      setRenaming(false);
      const prev = list.title;
      setList((l) => ({ ...l, title }));
      void (async () => {
        const res = await apiFetch(`/api/lists/${list.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        });
        if (!res.ok) setList((l) => ({ ...l, title: prev }));
        else trackEvent("list.renamed", {});
      })();
    },
    [list.id, list.title]
  );

  const activeEntry = activeId ? entries.find((e) => e.id === activeId) ?? null : null;

  return (
    <div className="screen">
      <header className="masthead">
        <div className="masthead-left">
          <BackButton />
          {/* Spec: "Atrium · {list_title}" — brand stays on (unlike other detail
              screens); .masthead-section already ellipsizes overflow. */}
          <MastheadTitle section={list.title || "Untitled list"} />
        </div>
      </header>
      <main id="main-content" className="content">
        <h1 className="sr-only">{list.title || "Untitled list"}</h1>
        {loading ? (
          <ListSkeleton />
        ) : entries.length === 0 ? (
          <div className="empty">
            <div className="glyph">▢</div>
            <p style={{ marginTop: 10 }}>
              This list is empty. Add items from a card&rsquo;s ⋯ menu — Add to List.
            </p>
          </div>
        ) : (
          <DndContext
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <SortableContext items={entries.map((e) => e.id)} strategy={verticalListSortingStrategy}>
              <div className="list" data-testid="list-screen-list">
                {entries.map((entry) => (
                  <SortableRow key={entry.id} entry={entry} onRemove={() => removeEntry(entry)} />
                ))}
              </div>
            </SortableContext>
            <DragOverlay>
              {activeEntry ? <CollectionRow entry={activeEntry} variant="list" /> : null}
            </DragOverlay>
          </DndContext>
        )}

        <button
          type="button"
          onClick={() => setRenaming(true)}
          aria-label="Edit list"
          className="fab"
          data-testid="list-edit-fab"
        >
          <Pencil />
        </button>
      </main>

      {renaming && (
        <ListRenameDialog
          initialTitle={list.title}
          onSave={rename}
          onCancel={() => setRenaming(false)}
        />
      )}
    </div>
  );
}
