"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
} from "react";
import type { Snippet } from "@/lib/snippets-db";

export type SnippetsView = "active" | "archived";

interface SnippetsContextValue {
  snippets: Snippet[];
  loading: boolean;
  view: SnippetsView;
  removeSnippet: (id: string) => Promise<void>;
  archiveSnippet: (id: string) => Promise<void>;
  unarchiveSnippet: (id: string) => Promise<void>;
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

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const url =
          view === "archived" ? "/api/snippets?status=archived" : "/api/snippets";
        const res = await fetch(url);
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

  const patchStatus = useCallback(
    async (id: string, archival_status: string) => {
      setSnippets((prev) => prev.filter((s) => s.id !== id));
      await fetch(`/api/snippets/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ archival_status }),
      });
    },
    []
  );

  const removeSnippet = useCallback(async (id: string) => {
    setSnippets((prev) => prev.filter((s) => s.id !== id));
    await fetch(`/api/snippets/${id}`, { method: "DELETE" });
  }, []);

  const archiveSnippet = useCallback(
    (id: string) => patchStatus(id, "archived"),
    [patchStatus]
  );
  const unarchiveSnippet = useCallback(
    (id: string) => patchStatus(id, "active"),
    [patchStatus]
  );

  return (
    <SnippetsContext.Provider
      value={{ snippets, loading, view, removeSnippet, archiveSnippet, unarchiveSnippet }}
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
