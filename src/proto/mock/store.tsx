"use client";

import React, { createContext, useContext, useMemo, useRef, useState } from "react";
import type { LibraryItem, ReceivedShare } from "./types";
import { SEED_ITEMS, SEED_SHARES } from "./seed";
import { estimateDuration } from "./markdown";

export const SHARE_TTL_DAYS = 30; // NEW: shared links now expire after 30 days

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

// Faithful-to-real metadata for a pasted URL. In the real app POST /api/items/link
// scrapes the page (~600-1000ms); here we fabricate a plausible card after a delay.
function fakeMetadata(url: string): Partial<LibraryItem> {
  let host = "link";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    /* ignore */
  }
  const colors = ["#6e2b2b", "#2f6db8", "#3a7d44", "#a6772e", "#1a1a1a"];
  const color = colors[host.length % colors.length];
  const titleCase = host.split(".")[0].replace(/^\w/, (c) => c.toUpperCase());
  return {
    title: `${titleCase}: a freshly saved article`,
    host,
    url,
    faviconColor: color,
    coverUrl: host.length % 2 === 0 ? "/proto/covers/cover-lamp.svg" : null,
    excerpt: "Saved just now — metadata fetched from the page.",
    wordCount: 1400,
    durationSec: estimateDuration(1400),
  };
}

interface StoreValue {
  items: LibraryItem[];
  shares: ReceivedShare[];
  profile: { name: string; email: string };
  getItem: (id: string) => LibraryItem | undefined;
  addLink: (url: string) => Promise<void>;
  addingLink: boolean;
  archiveItem: (id: string) => Promise<void>;
  restoreItem: (id: string) => Promise<void>;
  deleteItem: (id: string) => Promise<void>;
  reorder: (ids: string[]) => void;
  acceptShare: (id: string) => Promise<void>;
  rejectShare: (id: string) => Promise<void>;
  saveText: (id: string, patch: { title: string; bodyMarkdown: string }) => Promise<void>;
  createText: (patch: { title: string; bodyMarkdown: string }) => Promise<string>;
  applyRefine: (id: string, refined: string) => Promise<void>;
  revertRefine: (id: string) => Promise<void>;
  setProfileName: (name: string) => Promise<void>;
}

const StoreContext = createContext<StoreValue | null>(null);

export function MockStoreProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<LibraryItem[]>(() => clone(SEED_ITEMS));
  const [shares, setShares] = useState<ReceivedShare[]>(() => clone(SEED_SHARES));
  const [profile, setProfile] = useState({ name: "Reader", email: "you@example.com" });
  const [addingLink, setAddingLink] = useState(false);
  const idc = useRef(1000);

  const value = useMemo<StoreValue>(() => {
    const getItem = (id: string) =>
      items.find((i) => i.id === id) || shares.find((s) => s.item.id === id)?.item;

    return {
      items,
      shares,
      profile,
      addingLink,
      getItem,

      async addLink(url) {
        setAddingLink(true);
        await delay(850); // simulate scrape latency
        const meta = fakeMetadata(url);
        const item: LibraryItem = {
          id: `new-${idc.current++}`,
          type: "link",
          title: meta.title!,
          url,
          host: meta.host,
          coverUrl: meta.coverUrl,
          faviconColor: meta.faviconColor,
          excerpt: meta.excerpt,
          refinedMarkdown: null,
          createdAt: Date.now(),
          archivalStatus: "active",
          wordCount: meta.wordCount!,
          durationSec: meta.durationSec!,
          position: 0,
        };
        setItems((prev) => [item, ...prev]); // newest on top, like the real app
        setAddingLink(false);
      },

      async archiveItem(id) {
        // optimistic: card leaves the active list immediately
        setItems((prev) =>
          prev.map((i) => (i.id === id ? { ...i, archivalStatus: "archived" } : i)),
        );
        await delay(400); // PATCH in flight
      },

      async restoreItem(id) {
        // restore-to-top: bump position above everything (mirrors real getTopPosition)
        const top = Math.min(0, ...items.map((i) => i.position)) - 1;
        setItems((prev) =>
          prev.map((i) =>
            i.id === id ? { ...i, archivalStatus: "active", position: top } : i,
          ),
        );
        await delay(400);
      },

      async deleteItem(id) {
        setItems((prev) => prev.map((i) => (i.id === id ? { ...i, archivalStatus: "deleted" } : i)));
        await delay(400);
      },

      reorder(ids) {
        setItems((prev) => {
          const byId = new Map(prev.map((i) => [i.id, i]));
          const reordered = ids.map((id, idx) => ({ ...byId.get(id)!, position: idx }));
          const rest = prev.filter((i) => !ids.includes(i.id));
          return [...reordered, ...rest];
        });
      },

      async acceptShare(id) {
        const share = shares.find((s) => s.id === id);
        setShares((prev) => prev.filter((s) => s.id !== id));
        await delay(450);
        if (share) {
          setItems((prev) => [
            { ...share.item, id: `accepted-${idc.current++}`, archivalStatus: "active" },
            ...prev,
          ]);
        }
      },

      async rejectShare(id) {
        setShares((prev) => prev.filter((s) => s.id !== id));
        await delay(400);
      },

      async saveText(id, patch) {
        setItems((prev) =>
          prev.map((i) =>
            i.id === id
              ? {
                  ...i,
                  title: patch.title,
                  bodyMarkdown: patch.bodyMarkdown,
                  refinedMarkdown: null, // editing busts the refinement, like the real app
                  wordCount: (patch.bodyMarkdown.match(/\S+/g) || []).length,
                }
              : i,
          ),
        );
        await delay(500);
      },

      async createText(patch) {
        await delay(500);
        const id = `new-${idc.current++}`;
        const words = (patch.bodyMarkdown.match(/\S+/g) || []).length;
        setItems((prev) => [
          {
            id,
            type: "text",
            title: patch.title || "Untitled",
            bodyMarkdown: patch.bodyMarkdown,
            refinedMarkdown: null,
            createdAt: Date.now(),
            archivalStatus: "active",
            wordCount: words,
            durationSec: estimateDuration(words),
            position: 0,
          },
          ...prev,
        ]);
        return id;
      },

      async applyRefine(id, refined) {
        await delay(500); // PATCH persists the refinement
        setItems((prev) =>
          prev.map((i) => (i.id === id ? { ...i, refinedMarkdown: refined } : i)),
        );
      },

      async revertRefine(id) {
        setItems((prev) => prev.map((i) => (i.id === id ? { ...i, refinedMarkdown: null } : i)));
        await delay(350);
      },

      async setProfileName(name) {
        await delay(450);
        setProfile((p) => ({ ...p, name }));
      },
    };
  }, [items, shares, profile, addingLink]);

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore must be used inside MockStoreProvider");
  return ctx;
}

export const activeItems = (items: LibraryItem[]) =>
  items.filter((i) => i.archivalStatus === "active").sort((a, b) => a.position - b.position);
export const archivedItems = (items: LibraryItem[]) =>
  items.filter((i) => i.archivalStatus === "archived");
