"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import type { Snippet } from "@/lib/snippets-db";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import { between } from "@/lib/positions";
import { useConfirm } from "@/context/ConfirmProvider";
import { onSnippetRemoved, onCollectionChanged, onAddedToList } from "@/lib/snippet-events";

export type SnippetsView = "active" | "archived";

interface SnippetsContextValue {
  snippets: Snippet[];
  loading: boolean;
  view: SnippetsView;
  removeSnippet: (id: string) => Promise<void>;
  archiveSnippet: (id: string) => Promise<void>;
  unarchiveSnippet: (id: string) => Promise<void>;
  reorderSnippet: (
    id: string,
    prevPosition: number | null,
    nextPosition: number | null
  ) => Promise<void>;
  // Reorder this snippet within the MERGED Collection list (writes
  // collection_position via the cross-type endpoint). See collection.ts.
  reorderInCollection: (
    id: string,
    prevPosition: number | null,
    nextPosition: number | null
  ) => Promise<void>;
}

const SnippetsContext = createContext<SnippetsContextValue | null>(null);

export function SnippetsProvider({
  children,
  initialView = "active",
}: {
  children: React.ReactNode;
  initialView?: SnippetsView;
}) {
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [loading, setLoading] = useState(true);
  const view = initialView;
  const confirm = useConfirm();

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const url =
          view === "archived" ? "/api/snippets?status=archived" : "/api/snippets";
        const res = await apiFetch(url);
        if (res.ok) {
          const { snippets: fetched } = await res.json();
          if (!cancelled) setSnippets(fetched);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [view]);

  // A row moved INTO a list (Add-to-List picker) — drop it optimistically, no
  // refetch (see snippet-events).
  useEffect(
    () =>
      onAddedToList((d) => {
        if (d.kind === "passage") setSnippets((prev) => prev.filter((s) => s.id !== d.id));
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
          const url =
            view === "archived" ? "/api/snippets?status=archived" : "/api/snippets";
          const res = await apiFetch(url);
          if (res.ok) {
            const { snippets: fetched } = await res.json();
            setSnippets(fetched);
          }
        })();
      }),
    [view]
  );

  // Archiving / deleting a passage from the reading OVERLAY happens above this provider
  // (home stays mounted underneath), so it can't call the mutators directly — it fires a
  // decoupled event instead. Drop the row so the backed-out home list stays in sync (on
  // the standalone route the home list isn't mounted, so this never fires there).
  useEffect(() => onSnippetRemoved((id) => setSnippets((prev) => prev.filter((s) => s.id !== id))), []);

  const patchStatus = useCallback(
    async (id: string, archival_status: string) => {
      setSnippets((prev) => prev.filter((s) => s.id !== id));
      await apiFetch(`/api/snippets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archival_status }),
      });
    },
    []
  );

  const removeSnippet = useCallback(async (id: string) => {
    const ok = await confirm({
      title: "Delete this passage?",
      message: "This permanently removes it from your collection and can't be undone.",
      confirmLabel: "Delete",
    });
    if (!ok) return;
    setSnippets((prev) => prev.filter((s) => s.id !== id));
    await apiFetch(`/api/snippets/${id}`, { method: "DELETE" });
    trackEvent("content.deleted", { kind: "snippet" });
  }, [confirm]);

  const archiveSnippet = useCallback(
    async (id: string) => {
      await patchStatus(id, "archived");
      trackEvent("content.archived", { kind: "snippet" });
    },
    [patchStatus]
  );
  const unarchiveSnippet = useCallback(
    (id: string) => patchStatus(id, "active"),
    [patchStatus]
  );

  const reorderSnippet = useCallback(
    async (id: string, prevPosition: number | null, nextPosition: number | null) => {
      const snapshot = snippets.slice();

      // Optimistic position — same midpoint formula the server uses.
      let newPosition: number;
      if (prevPosition === null && nextPosition === null) newPosition = 0;
      else if (prevPosition === null) newPosition = nextPosition! - 1;
      else if (nextPosition === null) newPosition = prevPosition + 1;
      else newPosition = (prevPosition + nextPosition) / 2;

      setSnippets((prev) =>
        prev
          .map((s) => (s.id === id ? { ...s, position: newPosition } : s))
          .sort((a, b) => a.position - b.position)
      );

      try {
        const res = await apiFetch("/api/snippets/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, prevPosition, nextPosition }),
        });
        if (!res.ok) throw new Error("reorder failed");
        const { position } = await res.json();
        setSnippets((prev) =>
          prev
            .map((s) => (s.id === id ? { ...s, position } : s))
            .sort((a, b) => a.position - b.position)
        );
        trackEvent("content.reordered", { kind: "snippet" });
      } catch {
        setSnippets(snapshot);
      }
    },
    [snippets]
  );

  const reorderInCollection = useCallback(
    async (id: string, prevPosition: number | null, nextPosition: number | null) => {
      const snapshot = snippets.slice();
      const optimistic = between(prevPosition, nextPosition);
      setSnippets((prev) =>
        prev.map((s) => (s.id === id ? { ...s, collection_position: optimistic } : s))
      );
      try {
        const res = await apiFetch("/api/collection/reorder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id, type: "passage", prevPosition, nextPosition }),
        });
        if (!res.ok) throw new Error("reorder failed");
        const { collection_position } = await res.json();
        setSnippets((prev) =>
          prev.map((s) => (s.id === id ? { ...s, collection_position } : s))
        );
        trackEvent("content.reordered", { kind: "snippet" });
      } catch {
        setSnippets(snapshot);
      }
    },
    [snippets]
  );

  return (
    <SnippetsContext.Provider
      value={{ snippets, loading, view, removeSnippet, archiveSnippet, unarchiveSnippet, reorderSnippet, reorderInCollection }}
    >
      {children}
    </SnippetsContext.Provider>
  );
}

export function useSnippets() {
  const ctx = useContext(SnippetsContext);
  if (!ctx) throw new Error("useSnippets must be used within SnippetsProvider");
  return ctx;
}

// Null-safe variant for components that render both inside and OUTSIDE the
// provider (CollectionRow on the Inbox tab has neither Items nor Snippets
// provider — its actions come from the inbox context instead).
export function useSnippetsMaybe() {
  return useContext(SnippetsContext);
}
