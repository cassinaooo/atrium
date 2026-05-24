"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import type { Item } from "@/lib/db";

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
}

const ItemsContext = createContext<ItemsContextValue | null>(null);

export function ItemsProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setViewState] = useState<ItemsView>("active");

  const load = useCallback(async (v: ItemsView) => {
    setLoading(true);
    try {
      const url = v === "archived" ? "/api/items?status=archived" : "/api/items";
      const res = await fetch(url);
      if (res.ok) {
        const { items: fetched } = await res.json();
        setItems(fetched);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadOnce() {
      setLoading(true);
      try {
        const url = view === "archived" ? "/api/items?status=archived" : "/api/items";
        const res = await fetch(url);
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

  const setView = useCallback((v: ItemsView) => {
    setViewState(v);
  }, []);

  const addLink = useCallback(async (url: string) => {
    const res = await fetch("/api/items/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    if (!res.ok) throw new Error("Failed to save link");
    const { item } = await res.json();
    setItems((prev) => [item, ...prev].sort((a, b) => a.position - b.position));
  }, []);

  const removeItem = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    await fetch(`/api/items/${id}`, { method: "DELETE" });
  }, []);

  const archiveItem = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    await fetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archival_status: "archived" }),
    });
  }, []);

  const unarchiveItem = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    await fetch(`/api/items/${id}`, {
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
    await fetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_read: newVal }),
    });
  }, [items]);

  return (
    <ItemsContext.Provider
      value={{ items, loading, view, setView, addLink, removeItem, archiveItem, unarchiveItem, toggleRead }}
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
