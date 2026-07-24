"use client";

import React, { createContext, useContext, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import ListPickerDialog from "@/components/ListPickerDialog";
import { apiFetch } from "@/lib/api-fetch";
import { trackEvent } from "@/lib/telemetry";
import type { ListSummary } from "@/lib/lists-db";

export interface ListPickTarget {
  kind: "article" | "passage";
  id: string;
  // Collection/Archive card menus navigate to the target list after adding;
  // the passage reading view stays put (spec). Defaults to navigating.
  navigateOnAdd?: boolean;
  // Fired after the add succeeds (e.g. the reading view flips its button to
  // "Remove from list" and drops the row from the home list underneath).
  onAdded?: (listId: string) => void;
}

interface ListPickerContextValue {
  openListPicker: (target: ListPickTarget) => void;
}

const ListPickerContext = createContext<ListPickerContextValue | null>(null);

// Owns the "Add to list" picker dialog. Lives in the root layout (like
// ShareProvider) so card menus on any screen AND the passage reading view can
// open it.
export function ListPickerProvider({ children }: { children: React.ReactNode }) {
  const [target, setTarget] = useState<ListPickTarget | null>(null);
  const router = useRouter();

  const openListPicker = useCallback((t: ListPickTarget) => setTarget(t), []);

  const close = useCallback(() => setTarget(null), []);

  const add = useCallback(
    async (t: ListPickTarget, listId: string) => {
      const res = await apiFetch(`/api/lists/${listId}/entries`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: t.kind, id: t.id }),
      });
      if (!res.ok) throw new Error("Failed to add to list");
      trackEvent("list.item_added", { kind: t.kind });
      t.onAdded?.(listId);
      setTarget(null);
      if (t.navigateOnAdd !== false) router.push(`/lists/${listId}`);
    },
    [router]
  );

  const pick = useCallback(
    async (list: ListSummary) => {
      if (!target) return;
      try {
        await add(target, list.id);
      } catch {
        setTarget(null);
      }
    },
    [target, add]
  );

  const createAndPick = useCallback(
    async (title: string) => {
      if (!target) return;
      try {
        const res = await apiFetch("/api/lists", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title }),
        });
        if (!res.ok) throw new Error("Failed to create list");
        const { list } = await res.json();
        trackEvent("list.created", {});
        await add(target, list.id);
      } catch {
        setTarget(null);
      }
    },
    [target, add]
  );

  return (
    <ListPickerContext.Provider value={{ openListPicker }}>
      {children}
      {target && (
        <ListPickerDialog onPick={pick} onCreateAndPick={createAndPick} onCancel={close} />
      )}
    </ListPickerContext.Provider>
  );
}

export function useListPicker() {
  const ctx = useContext(ListPickerContext);
  if (!ctx) throw new Error("useListPicker must be used within ListPickerProvider");
  return ctx;
}
