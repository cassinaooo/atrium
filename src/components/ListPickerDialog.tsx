"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";
import { apiFetch } from "@/lib/api-fetch";
import type { ListSummary } from "@/lib/lists-db";
import { ListGlyph, Plus } from "./atrium-icons";

// "Add to List" picker: the user's active lists; tapping one adds the item
// immediately — no extra confirm step (spec). "New list…" flips the dialog into
// a one-field create form (this is the ONE place lists are created), which
// creates the list and adds the item in a single flow.
export default function ListPickerDialog({
  onPick,
  onCreateAndPick,
  onCancel,
}: {
  onPick: (list: ListSummary) => void;
  onCreateAndPick: (title: string) => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);

  const [lists, setLists] = useState<ListSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch("/api/lists");
        if (res.ok) {
          const { lists: fetched } = await res.json();
          if (!cancelled) setLists(fetched);
        } else if (!cancelled) setLists([]);
      } catch {
        if (!cancelled) setLists([]);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <>
      <div className="scrim" data-haptic="hard" onClick={onCancel} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="list-picker-title"
        data-testid="list-picker"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="list-picker-title" className="sheet-title">
          {creating ? "New list" : "Add to list"}
        </h2>

        {creating ? (
          <>
            <input
              type="text"
              data-testid="list-picker-new-name"
              aria-label="List name"
              placeholder="List name"
              className="field"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && name.trim() && !busy) {
                  setBusy(true);
                  onCreateAndPick(name.trim());
                }
              }}
              autoFocus
              style={{ width: "100%", marginBottom: 16 }}
            />
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button type="button" data-testid="list-picker-new-cancel" onClick={() => setCreating(false)} className="btn btn-ghost">
                Back
              </button>
              <button
                type="button"
                data-testid="list-picker-new-save"
                disabled={!name.trim() || busy}
                onClick={() => {
                  setBusy(true);
                  onCreateAndPick(name.trim());
                }}
                className="btn btn-brass"
              >
                Create
              </button>
            </div>
          </>
        ) : (
          <>
            {lists === null ? (
              <p style={{ color: "var(--muted)", fontSize: 14, margin: "8px 0 12px" }}>Loading…</p>
            ) : lists.length === 0 ? (
              <p style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 12px" }}>
                No lists yet — create your first one.
              </p>
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 2, margin: "8px 0 12px", maxHeight: 320, overflowY: "auto" }}>
                {lists.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    data-testid="list-picker-item"
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      onPick(l);
                    }}
                    className="btn btn-ghost"
                    style={{ display: "flex", alignItems: "center", gap: 10, width: "100%", justifyContent: "flex-start" }}
                  >
                    <ListGlyph />
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.title || "Untitled list"}</span>
                    <span style={{ marginLeft: "auto", color: "var(--muted)", fontSize: 12, flex: "0 0 auto" }}>
                      {l.item_count} {l.item_count === 1 ? "item" : "items"}
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div style={{ display: "flex", gap: 10, justifyContent: "space-between" }}>
              <button
                type="button"
                data-testid="list-picker-new"
                onClick={() => setCreating(true)}
                className="btn btn-ghost"
                style={{ display: "flex", alignItems: "center", gap: 8 }}
              >
                <Plus /> New list…
              </button>
              <button type="button" data-testid="list-picker-cancel" onClick={onCancel} className="btn btn-ghost">
                Cancel
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
