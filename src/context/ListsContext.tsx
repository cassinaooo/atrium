"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";
import type { ListSummary } from "@/lib/lists-db";
import type { DeleteListMode } from "@/lib/lists-db";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";
import { between } from "@/lib/positions";
import { notifyCollectionChanged, onCollectionChanged, onAddedToList } from "@/lib/snippet-events";

export type ListsView = "active" | "archived";

interface ListsContextValue {
  lists: ListSummary[];
  loading: boolean;
  view: ListsView;
  archiveList: (id: string) => Promise<void>;
  unarchiveList: (id: string) => Promise<void>;
  // The delete-choice dialog lives in the card (CollectionRow); by the time this
  // runs the user has already picked what happens to the children.
  deleteList: (id: string, mode: DeleteListMode) => Promise<void>;
  reorderInCollection: (id: string, prevPosition: number | null, nextPosition: number | null) => Promise<void>;
}

const ListsContext = createContext<ListsContextValue | null>(null);

// Parallel to Items/SnippetsProvider: the merged Collection (and the Archive)
// mounts all three, and CollectionList/ArchiveView merge the rows. The list
// DETAIL screen does NOT use this — it owns its own fetch (see ListScreen).
export function ListsProvider({
  children,
  initialView = "active",
}: {
  children: React.ReactNode;
  initialView?: ListsView;
}) {
  const [lists, setLists] = useState<ListSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [view] = useState<ListsView>(initialView);
  useEffect(() => {
    let cancelled = false;

    async function loadOnce() {
      setLoading(true);
      try {
        const url = view === "archived" ? "/api/lists?status=archived" : "/api/lists";
        const res = await apiFetch(url);
        if (res.ok) {
          const { lists: fetched } = await res.json();
          if (!cancelled) setLists(fetched);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadOnce();
    return () => { cancelled = true; };
  }, [view]);

  // A row moved into a list via the picker — adjust the count OPTIMISTICALLY
  // (no refetch): bump the target list, or insert it when the picker just
  // created it ("New list…"; item_count = 1, its first member). Archived view:
  // bumping an id we don't hold is a no-op; a created list is active-only.
  useEffect(
    () =>
      onAddedToList((d) => {
        setLists((prev) => {
          if (d.createdList) {
            if (view !== "active" || prev.some((l) => l.id === d.createdList!.id)) return prev;
            return [{ ...d.createdList, item_count: 1 }, ...prev];
          }
          return prev.map((l) => (l.id === d.listId ? { ...l, item_count: l.item_count + 1 } : l));
        });
      }),
    [view]
  );

  // Rows were released / removed elsewhere (delete-release, reading-view
  // remove) — silent refresh for counts, no loading flag (no skeleton flash).
  useEffect(
    () =>
      onCollectionChanged(() => {
        void (async () => {
          const url = view === "archived" ? "/api/lists?status=archived" : "/api/lists";
          const res = await apiFetch(url);
          if (res.ok) {
            const { lists: fetched } = await res.json();
            setLists(fetched);
          }
        })();
      }),
    [view]
  );

  const archiveList = useCallback(async (id: string) => {
    setLists((prev) => prev.filter((l) => l.id !== id));
    await apiFetch(`/api/lists/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "archived" }),
    });
    trackEvent("content.archived", { kind: "list" });
  }, []);

  const unarchiveList = useCallback(async (id: string) => {
    setLists((prev) => prev.filter((l) => l.id !== id));
    await apiFetch(`/api/lists/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "active" }),
    });
  }, []);

  const deleteList = useCallback(async (id: string, mode: DeleteListMode) => {
    setLists((prev) => prev.filter((l) => l.id !== id));
    await apiFetch(`/api/lists/${id}?mode=${mode}`, { method: "DELETE" });
    trackEvent("content.deleted", { kind: "list", mode });
    // Released children reappear in the Collection/Archive — the mounted
    // Items/Snippets providers refetch on this signal (they filtered those
    // rows out while the list held them).
    if (mode === "release-items") notifyCollectionChanged();
  }, []);

  const reorderInCollection = useCallback(
    async (id: string, prevPosition: number | null, nextPosition: number | null) => {
      const snapshot = lists.slice();
      const optimistic = between(prevPosition, nextPosition);
      setLists((prev) =>
        prev.map((l) => (l.id === id ? { ...l, collection_position: optimistic } : l))
      );
      try {
        const res = await apiFetch("/api/collection/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, type: "list", prevPosition, nextPosition }),
        });
        if (!res.ok) throw new Error("reorder failed");
        const { collection_position } = await res.json();
        setLists((prev) =>
          prev.map((l) => (l.id === id ? { ...l, collection_position } : l))
        );
        trackEvent("content.reordered", { kind: "list" });
      } catch {
        setLists(snapshot);
      }
    },
    [lists]
  );

  return (
    <ListsContext.Provider
      value={{ lists, loading, view, archiveList, unarchiveList, deleteList, reorderInCollection }}
    >
      {children}
    </ListsContext.Provider>
  );
}

export function useLists() {
  const ctx = useContext(ListsContext);
  if (!ctx) throw new Error("useLists must be used within ListsProvider");
  return ctx;
}

// Null-safe variant, mirroring useItemsMaybe: CollectionRow renders on screens
// that don't mount this provider (the Inbox tab, the list detail screen).
export function useListsMaybe() {
  return useContext(ListsContext);
}
