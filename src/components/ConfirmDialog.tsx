"use client";

import { useEffect, useRef } from "react";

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
  // Park focus on Cancel so a stray keypress (Enter/Space) dismisses rather than
  // confirms — Cancel is always the safe default.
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
    <div
      data-testid="confirm-dialog-backdrop"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4"
      // Tap outside the panel = cancel.
      onClick={onCancel}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        data-testid="confirm-dialog"
        className="w-[min(22rem,90vw)] rounded-2xl bg-white p-5 shadow-xl"
        // Keep clicks inside the panel from bubbling to the backdrop.
        onClick={(e) => e.stopPropagation()}
      >
        <h2
          id="confirm-dialog-title"
          data-testid="confirm-dialog-title"
          className="text-base font-semibold text-gray-900"
        >
          {title}
        </h2>
        {message && (
          <p data-testid="confirm-dialog-message" className="mt-2 text-sm text-gray-500">
            {message}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            data-testid="confirm-dialog-cancel"
            onClick={onCancel}
            className="min-h-11 rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            data-testid="confirm-dialog-confirm"
            onClick={onConfirm}
            className={`min-h-11 rounded-lg px-4 text-sm font-medium text-white ${
              danger ? "bg-red-600 hover:bg-red-700" : "bg-blue-600 hover:bg-blue-700"
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
