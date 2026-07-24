"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";

// Edit-a-list (for now = rename only, spec): one text field, Cancel / Save.
export default function ListRenameDialog({
  initialTitle,
  onSave,
  onCancel,
}: {
  initialTitle: string;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);

  const [title, setTitle] = useState(initialTitle);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const canSave = Boolean(title.trim());

  return (
    <>
      <div className="scrim" data-haptic="hard" onClick={onCancel} />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="list-rename-title"
        data-testid="list-rename-dialog"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="list-rename-title" className="sheet-title">
          List name
        </h2>
        <input
          type="text"
          data-testid="list-rename-input"
          aria-label="List name"
          className="field"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && canSave) onSave(title.trim());
          }}
          autoFocus
          style={{ width: "100%", margin: "8px 0 18px" }}
        />
        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button type="button" data-testid="list-rename-cancel" onClick={onCancel} className="btn btn-ghost">
            Cancel
          </button>
          <button
            type="button"
            data-testid="list-rename-save"
            disabled={!canSave}
            onClick={() => onSave(title.trim())}
            className="btn btn-brass"
          >
            Save
          </button>
        </div>
      </div>
    </>
  );
}
