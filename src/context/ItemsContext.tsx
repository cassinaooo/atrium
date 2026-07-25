"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import type { Item } from "@/lib/db";
import { trackEvent } from "@/lib/telemetry";
import { apiFetch } from "@/lib/api-fetch";
import { between } from "@/lib/positions";
import { onCollectionChanged, onAddedToList } from "@/lib/snippet-events";
import { useConfirm } from "@/context/ConfirmProvider";

export type ItemsView = "active" | "archived";

interface ItemsContextValue {
  items: Item[];
  loading: boolean;
  view: ItemsView;
  setView: (v: ItemsView) => void;
  addLink: (url: string) => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  archiveItem: (id: string) => Promise<void>;
  unarchiveItem: (id: string) => Promise<void>;
  toggleRead: (id: string) => Promise<void>;
  reorderItem: (id: string, prevPosition: number | null, nextPosition: number | null) => Promise<void>;
  // Reorder this link within the MERGED Collection list (writes collection_position
  // via the cross-type endpoint). Neighbours may be of either type. See collection.ts.
  reorderInCollection: (id: string, prevPosition: number | null, nextPosition: number | null) => Promise<void>;
}

const ItemsContext = createContext<ItemsContextValue | null>(null);

export function ItemsProvider({
  children,
  initialView = "active",
}: {
  children: React.ReactNode;
  initialView?: ItemsView;
}) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setViewState] = useState<ItemsView>(initialView);
  const confirm = useConfirm();

  useEffect(() => {
    let cancelled = false;

    async function loadOnce() {
      setLoading(true);
      try {
        const url = view === "archived" ? "/api/items?status=archived" : "/api/items";
        const res = await apiFetch(url);
        if (res.ok) {
          const { items: fetched } = await res.json();
          if (!cancelled) setItems(fetched);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadOnce();
    return () => { cancelled = true; };
  }, [view]);

  // A row moved INTO a list (Add-to-List picker) — drop it optimistically, no
  // refetch (see snippet-events).
  useEffect(
    () =>
      onAddedToList((d) => {
        if (d.kind === "article") setItems((prev) => prev.filter((i) => i.id !== d.id));
      }),
    []
  );

  // A list operation RELEASED rows back into the Collection/Archive (they were
  // filtered out of this provider's fetch while inside the list, so a
  // drop-by-id event can't cover it). Refresh SILENTLY — no loading flag, so
  // the view doesn't flash to skeleton.
  useEffect(
    () =>
      onCollectionChanged(() => {
        void (async () => {
          const url = view === "archived" ? "/api/items?status=archived" : "/api/items";
          const res = await apiFetch(url);
          if (res.ok) {
            const { items: fetched } = await res.json();
            setItems(fetched);
          }
        })();
      }),
    [view]
  );

  const setView = useCallback((v: ItemsView) => {
    setViewState(v);
  }, []);

  const addLink = useCallback(async (url: string) => {
    const res = await apiFetch("/api/items/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) throw new Error("Failed to save link");
    const { item } = await res.json();
    // `titled` is a boolean quality signal (did fetch-meta resolve a title?) —
    // never the title/url itself.
    trackEvent("link.saved", { titled: Boolean(item?.title) });
    setItems((prev) => [item, ...prev].sort((a, b) => a.position - b.position));
  }, []);

  const removeItem = useCallback(async (id: string) => {
    const ok = await confirm({
      title: "Delete this article?",
      message: "This permanently removes it from your collection and can't be undone.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setItems((prev) => prev.filter((i) => i.id !== id));
    await apiFetch(`/api/items/${id}`, { method: "DELETE" });
    trackEvent("content.deleted", { kind: "link" });
  }, [confirm]);

  const archiveItem = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    await apiFetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "archived" }),
    });
    trackEvent("content.archived", { kind: "link" });
  }, []);

  const unarchiveItem = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    await apiFetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "active" }),
    });
  }, []);

  const toggleRead = useCallback(async (id: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, is_read: !i.is_read } : i))
    );
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const newVal = !item.is_read;
    await apiFetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_read: newVal }),
    });
  }, [items]);

  const reorderItem = useCallback(
    async (id: string, prevPosition: number | null, nextPosition: number | null) => {
      // Snapshot for rollback
      const snapshot = items.slice();

      // Compute optimistic position (same formula the server uses)
      let newPosition: number;
      if (prevPosition === null && nextPosition === null) {
        newPosition = 0;
      } else if (prevPosition === null) {
        newPosition = nextPosition! - 1;
      } else if (nextPosition === null) {
        newPosition = prevPosition + 1;
      } else {
        newPosition = (prevPosition + nextPosition) / 2;
      }

      setItems((prev) =>
        prev
          .map((i) => (i.id === id ? { ...i, position: newPosition } : i))
          .sort((a, b) => a.position - b.position)
      );

      try {
        const res = await apiFetch("/api/items/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, prevPosition, nextPosition }),
        });
        if (!res.ok) throw new Error("reorder failed");
        // Sync the authoritative position from the server
        const { position } = await res.json();
        setItems((prev) =>
          prev
            .map((i) => (i.id === id ? { ...i, position } : i))
            .sort((a, b) => a.position - b.position)
        );
        trackEvent("content.reordered", { kind: "link" });
      } catch {
        // Rollback on error
        setItems(snapshot);
      }
    },
    [items]
  );

  const reorderInCollection = useCallback(
    async (id: string, prevPosition: number | null, nextPosition: number | null) => {
      const snapshot = items.slice();
      const optimistic = between(prevPosition, nextPosition);
      setItems((prev) =>
        prev.map((i) => (i.id === id ? { ...i, collection_position: optimistic } : i))
      );
      try {
        const res = await apiFetch("/api/collection/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, type: "article", prevPosition, nextPosition }),
        });
        if (!res.ok) throw new Error("reorder failed");
        const { collection_position } = await res.json();
        setItems((prev) =>
          prev.map((i) => (i.id === id ? { ...i, collection_position } : i))
        );
        trackEvent("content.reordered", { kind: "link" });
      } catch {
        setItems(snapshot);
      }
    },
    [items]
  );

  return (
    <ItemsContext.Provider
      value={{ items, loading, view, setView, addLink, removeItem, archiveItem, unarchiveItem, toggleRead, reorderItem, reorderInCollection }}
    >
      {children}
    </ItemsContext.Provider>
  );
}

export function useItems() {
  const ctx = useContext(ItemsContext);
  if (!ctx) throw new Error("useItems must be used within ItemsProvider");
  return ctx;
}

// Null-safe variant for components that render both inside and OUTSIDE the
// provider (CollectionRow on the Inbox tab has neither Items nor Snippets
// provider — its actions come from the inbox context instead).
export function useItemsMaybe() {
  return useContext(ItemsContext);
}
