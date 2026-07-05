"use client";

import { useEffect, useRef } from "react";
import { useFocusTrap } from "@/hooks/useFocusTrap";

export interface ConfirmDialogProps {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  // Destructive actions render the confirm button in red.
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

// A centered modal confirmation. Used to gate irreversible actions (delete,
// reject a received share) so they can't fire from a single accidental tap:
// Confirm sits away from the trigger and Cancel is the easy/default target.
// Backdrop tap and Escape both cancel — i.e. "nothing happens".
export default function ConfirmDialog({
  title,
  message,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // Trap Tab within the dialog and restore focus to the trigger on close.
  const dialogRef = useRef<HTMLDivElement>(null);
  useFocusTrap(dialogRef);

  // Park focus on Cancel so a stray keypress (Enter/Space) dismisses rather than
  // confirms — Cancel is always the safe default. (Runs after the trap's
  // initial focus; Cancel is the intended landing spot, not just the first tab.)
  const cancelRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  // Escape cancels, anywhere.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onCancel();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <>
      <div data-testid="confirm-dialog-backdrop" className="scrim" data-haptic="hard" onClick={onCancel} />
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        data-testid="confirm-dialog"
        className="dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="confirm-dialog-title" data-testid="confirm-dialog-title" className="sheet-title">
          {title}
        </h2>
        {message && (
          <p data-testid="confirm-dialog-message" style={{ color: "var(--ink-soft)", fontSize: 14, lineHeight: 1.5, margin: "8px 0 18px" }}>
            {message}
          </p>
        )}

        <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
          <button ref={cancelRef} type="button" data-testid="confirm-dialog-cancel" onClick={onCancel} className="btn btn-ghost">
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="confirm-dialog-confirm"
            onClick={onConfirm}
            className={`btn ${danger ? "btn-danger" : "btn-brass"}`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </>
  );
}
