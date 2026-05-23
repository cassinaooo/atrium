"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import type { Item } from "@/lib/db";
import type { ExtractedContent } from "@/lib/extract-client";

interface ItemsContextValue {
  items: Item[];
  loading: boolean;
  addLink: (url: string, extracted: ExtractedContent | null) => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  archiveItem: (id: string) => Promise<void>;
  toggleRead: (id: string) => Promise<void>;
}

const ItemsContext = createContext<ItemsContextValue | null>(null);

export function ItemsProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function load() {
      try {
        const res = await fetch("/api/items");
        if (res.ok) {
          const { items: fetched } = await res.json();
          if (!cancelled) setItems(fetched);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    load();
    return () => { cancelled = true; };
  }, []);

  const addLink = useCallback(async (url: string, extracted: ExtractedContent | null) => {
    const res = await fetch("/api/items/link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        title: extracted?.title ?? new URL(url).hostname,
        content_html: extracted?.content_html ?? "",
        excerpt: extracted?.excerpt ?? "",
        cover_url: extracted?.cover_url ?? null,
      }),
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
  }, [items]);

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
      value={{ items, loading, addLink, removeItem, archiveItem, toggleRead }}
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
