"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import { apiFetch } from "@/lib/api-fetch";
import type { InboxEntry } from "@/lib/shares-db";
import { trackEvent } from "@/lib/telemetry";
import { useConfirm } from "@/context/ConfirmProvider";
import { onSnippetRemoved } from "@/lib/snippet-events";

interface SharedContextValue {
  entries: InboxEntry[];
  loading: boolean;
  // Save: flip the materialized inbox row into the Collection (top).
  saveEntry: (shareId: string) => Promise<void>;
  // Dismiss: drop the copy (confirm-gated — it can't be recovered).
  dismissEntry: (shareId: string) => Promise<void>;
}

const SharedContext = createContext<SharedContextValue | null>(null);

// The Inbox's data: received shares as MATERIALIZED rows (real recipient-owned
// snippets/items with archival_status 'inbox') + their share ids — the exact
// same shapes the Collection renders, so the Inbox reuses CollectionRow and
// the reading view untouched.
export function SharedProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = useState<InboxEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const confirm = useConfirm();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiFetch("/api/shares");
        if (res.ok) {
          const { entries: fetched } = await res.json();
          if (!cancelled) setEntries(fetched);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, []);

  // The reading view saves/dismisses through its own seam (/api/inbox/action +
  // notifySnippetRemoved) — drop the row from the still-mounted Inbox list.
  useEffect(
    () =>
      onSnippetRemoved((id) =>
        setEntries((prev) => prev.filter((e) => e.snippet?.id !== id))
      ),
    []
  );

  const act = useCallback(async (shareId: string, action: "accept" | "reject") => {
    setEntries((prev) => prev.filter((e) => e.shareId !== shareId));
    trackEvent(action === "accept" ? "share.accepted" : "share.rejected");
    await apiFetch(`/api/shares/${shareId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
  }, []);

  const saveEntry = useCallback((shareId: string) => act(shareId, "accept"), [act]);
  const dismissEntry = useCallback(
    async (shareId: string) => {
      // Dismiss discards this one-time shared copy — the recipient can't get it
      // back — so gate it behind a confirmation like a delete.
      const ok = await confirm({
        title: "Dismiss this share?",
        message: "It will be removed from your inbox. The sender isn't affected.",
        confirmLabel: "Dismiss",
      });
      if (!ok) return;
      await act(shareId, "reject");
    },
    [act, confirm]
  );

  return (
    <SharedContext.Provider value={{ entries, loading, saveEntry, dismissEntry }}>
      {children}
    </SharedContext.Provider>
  );
}

export function useSharedItems() {
  const ctx = useContext(SharedContext);
  if (!ctx) throw new Error("useSharedItems must be used within SharedProvider");
  return ctx;
}
