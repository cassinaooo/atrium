"use client";

import { useEffect, useRef } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";

// Deleting a list always asks what happens to the items inside (spec): delete
// them too, or release them back to wherever the list lived — the Collection
// for an active list, the Archive for an archived one. Mirrors ConfirmDialog's
// markup/focus behavior; Cancel is the safe default target.
export default function ListDeleteDialog({
  listTitle,
  releaseLabel,
  onDeleteItems,
  onReleaseItems,
  onCancel,
}: {
  listTitle: string;
  // "Return items to Collection" | "Return items to Archive"
  releaseLabel: string;
  onDeleteItems: () => void;
  onReleaseItems: () => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);

  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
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
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="list-delete-title"
        data-testid="list-delete-dialog"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="list-delete-title" className="sheet-title">
          Delete this list?
        </h2>
        <p style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 18px" }}>
          “{listTitle}” will be deleted. What should happen to the items inside it?
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <button
            type="button"
            data-testid="list-delete-items"
            onClick={onDeleteItems}
            className="btn btn-danger"
          >
            Delete items too
          </button>
          <button
            type="button"
            data-testid="list-delete-release-items"
            onClick={onReleaseItems}
            className="btn btn-ghost"
          >
            {releaseLabel}
          </button>
          <button
            ref={cancelRef}
            type="button"
            data-testid="list-delete-cancel"
            onClick={onCancel}
            className="btn btn-ghost"
          >
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}
