"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import { apiFetch } from "@/lib/api-fetch";
import type { Share } from "@/lib/shares-db";
import { trackEvent } from "@/lib/telemetry";
import { useConfirm } from "@/context/ConfirmProvider";

interface SharedContextValue {
  shares: Share[];
  loading: boolean;
  // Swipe left: move the shared item into the recipient's own native tab.
  acceptShare: (id: string) => Promise<void>;
  // Swipe right: drop it from the recipient's account (sender unaffected).
  rejectShare: (id: string) => Promise<void>;
}

const SharedContext = createContext<SharedContextValue | null>(null);

export function SharedProvider({ children }: { children: React.ReactNode }) {
  const [shares, setShares] = useState<Share[]>([]);
  const [loading, setLoading] = useState(true);
  const confirm = useConfirm();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiFetch("/api/shares");
        if (res.ok) {
          const { shares: fetched } = await res.json();
          if (!cancelled) setShares(fetched);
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

  const act = useCallback(async (id: string, action: "accept" | "reject") => {
    setShares((prev) => prev.filter((s) => s.id !== id));
    trackEvent(action === "accept" ? "share.accepted" : "share.rejected");
    await apiFetch(`/api/shares/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
  }, []);

  const acceptShare = useCallback((id: string) => act(id, "accept"), [act]);
  const rejectShare = useCallback(
    async (id: string) => {
      // Reject discards this one-time shared copy — the recipient can't get it
      // back — so gate it behind a confirmation like a delete.
      const ok = await confirm({
        title: "Remove this share?",
        message: "It will be removed from your account. The sender isn't affected.",
        confirmLabel: "Remove",
      });
      if (!ok) return;
      await act(id, "reject");
    },
    [act, confirm]
  );

  return (
    <SharedContext.Provider value={{ shares, loading, acceptShare, rejectShare }}>
      {children}
    </SharedContext.Provider>
  );
}

export function useSharedItems() {
  const ctx = useContext(SharedContext);
  if (!ctx) throw new Error("useSharedItems must be used within SharedProvider");
  return ctx;
}
