"use client";

import { useEffect, useRef, useState } from "react";

// The 3-dots overflow menu on a card. Holds the actions that used to live on
// swipe / long-press (archive, delete, share) — moving them here fixes the iOS
// gesture conflict where a hold could mean reorder OR share. Hold is now
// reorder-only; this menu is the single discoverable path for card actions.
//
// Each card wires its own handlers from its context. The button + menu stop
// pointer/click propagation so opening the menu never also opens the card.
export default function CardActionsMenu({
  onShare,
  onArchive,
  onDelete,
  archiveLabel = "Archive",
}: {
  onShare: () => void;
  onArchive: () => void;
  onDelete: () => void;
  // "Archive" in active views, "Restore" in the Archive tab.
  archiveLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  // Close on any outside pointerdown.
  useEffect(() => {
    if (!open) return;
    function onDocPointerDown(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => document.removeEventListener("pointerdown", onDocPointerDown);
  }, [open]);

  // Stop the card's tap-to-open from firing when interacting with the menu.
  const swallow = (e: React.SyntheticEvent) => e.stopPropagation();

  function run(action: () => void) {
    return (e: React.MouseEvent) => {
      e.stopPropagation();
      setOpen(false);
      action();
    };
  }

  return (
    <div ref={ref} className="relative flex-shrink-0" onPointerDown={swallow} onClick={swallow}>
      <button
        type="button"
        data-testid="card-menu-button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="flex h-7 w-7 items-center justify-center rounded-full text-lg leading-none text-gray-400 hover:bg-gray-100 hover:text-gray-600"
      >
        ⋯
      </button>

      {open && (
        <div
          role="menu"
          data-testid="card-menu"
          className="absolute right-0 top-full z-50 mt-1 w-36 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="card-menu-share"
            onClick={run(onShare)}
            className="block w-full px-3 py-2 text-left text-gray-700 hover:bg-gray-50"
          >
            Share
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="card-menu-archive"
            onClick={run(onArchive)}
            className="block w-full px-3 py-2 text-left text-gray-700 hover:bg-gray-50"
          >
            {archiveLabel}
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="card-menu-delete"
            onClick={run(onDelete)}
            className="block w-full px-3 py-2 text-left text-red-600 hover:bg-red-50"
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
