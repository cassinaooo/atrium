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
import { between } from "@/lib/positions";
import {
  getOfflineItems,
  upsertOfflineItem,
  deleteOfflineItem,
} from "@/lib/offline-db";
import { syncFromServer } from "@/lib/sync";

interface ItemsContextValue {
  items: Item[];
  loading: boolean;
  addLink: (url: string, extracted: ExtractedContent | null) => Promise<void>;
  uploadFile: (file: File) => Promise<void>;
  removeItem: (id: string) => Promise<void>;
  toggleRead: (id: string) => Promise<void>;
  reorder: (id: string, newIndex: number) => Promise<void>;
}

const ItemsContext = createContext<ItemsContextValue | null>(null);

export function ItemsProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);

  // Load from IndexedDB first, then sync from server
  useEffect(() => {
    let cancelled = false;

    async function load() {
      const local = await getOfflineItems();
      if (!cancelled) setItems(local);

      try {
        const fresh = await syncFromServer();
        if (!cancelled && fresh.length > 0) {
          // Re-fetch full sorted list from IndexedDB after sync
          const updated = await getOfflineItems();
          if (!cancelled) setItems(updated);
        }
      } catch {
        // Offline — local data is what we have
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
    await upsertOfflineItem(item);
    setItems((prev) => [item, ...prev].sort((a, b) => a.position - b.position));
  }, []);

  const uploadFile = useCallback(async (file: File) => {
    const contentType = file.type || "application/octet-stream";

    // 1. Get signed upload URL
    const res = await fetch("/api/items/file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: file.name, contentType }),
    });
    if (!res.ok) throw new Error("Failed to initiate upload");
    const { signedUrl, filePath, type } = await res.json();

    // 2. Upload directly to Supabase Storage
    const uploadRes = await fetch(signedUrl, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: file,
    });
    if (!uploadRes.ok) throw new Error("Upload failed");

    // 3. Store file blob locally for offline access
    const arrayBuffer = await file.arrayBuffer();

    // 4. Confirm item creation in DB
    const confirmRes = await fetch("/api/items/file/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        filePath,
        type,
        title: file.name.replace(/\.[^.]+$/, ""),
      }),
    });
    if (!confirmRes.ok) throw new Error("Failed to confirm upload");
    const { item } = await confirmRes.json();

    // Store with blob for offline reading
    await upsertOfflineItem({ ...item, file_blob: arrayBuffer });
    setItems((prev) => [item, ...prev].sort((a, b) => a.position - b.position));
  }, []);

  const removeItem = useCallback(async (id: string) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    await deleteOfflineItem(id);
    await fetch(`/api/items/${id}`, { method: "DELETE" });
  }, []);

  const toggleRead = useCallback(async (id: string) => {
    setItems((prev) =>
      prev.map((i) => (i.id === id ? { ...i, is_read: !i.is_read } : i))
    );
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const newVal = !item.is_read;
    await upsertOfflineItem({ ...item, is_read: newVal });
    await fetch(`/api/items/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_read: newVal }),
    });
  }, [items]);

  const reorder = useCallback(async (id: string, newIndex: number) => {
    const sorted = [...items].sort((a, b) => a.position - b.position);
    const currentIndex = sorted.findIndex((i) => i.id === id);
    if (currentIndex === -1 || currentIndex === newIndex) return;

    const without = sorted.filter((i) => i.id !== id);
    const prevPosition = newIndex > 0 ? without[newIndex - 1].position : null;
    const nextPosition = newIndex < without.length ? without[newIndex].position : null;
    const newPosition = between(prevPosition, nextPosition);

    const updated = sorted.map((i) =>
      i.id === id ? { ...i, position: newPosition } : i
    );
    setItems(updated.sort((a, b) => a.position - b.position));

    const item = items.find((i) => i.id === id)!;
    await upsertOfflineItem({ ...item, position: newPosition });

    await fetch("/api/items/reorder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, prevPosition, nextPosition }),
    });
  }, [items]);

  return (
    <ItemsContext.Provider
      value={{ items, loading, addLink, uploadFile, removeItem, toggleRead, reorder }}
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
