"use client";

import { useEffect, useRef, useState } from "react";

// One menu item. Cards either use the default Share/Archive/Delete set or pass
// a custom `actions` list (the Shared tab uses Accept/Reject).
export interface CardAction {
  label: string;
  testid: string;
  onClick: () => void;
  // Renders in red (destructive).
  danger?: boolean;
}

// The 3-dots overflow menu on a card. Holds the actions that used to live on
// swipe / long-press (archive, delete, share) — moving them here fixes the iOS
// gesture conflict where a hold could mean reorder OR share. Hold is now
// reorder-only; this menu is the single discoverable path for card actions.
// Every list view (Links / Snippets / Archive / Shared with me) routes its card
// actions through this one component so they look and behave identically.
//
// Each card wires its own handlers from its context. The button + menu stop
// pointer/click propagation so opening the menu never also opens the card.
export default function CardActionsMenu({
  onShare,
  onArchive,
  onDelete,
  archiveLabel = "Archive",
  actions,
}: {
  onShare?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  // "Archive" in active views, "Restore" in the Archive tab.
  archiveLabel?: string;
  // Custom action set; when provided it replaces the default Share/Archive/
  // Delete trio (used by the Shared tab for Accept/Reject).
  actions?: CardAction[];
}) {
  const items: CardAction[] =
    actions ?? [
      { label: "Share", testid: "card-menu-share", onClick: onShare ?? (() => {}) },
      { label: archiveLabel, testid: "card-menu-archive", onClick: onArchive ?? (() => {}) },
      { label: "Delete", testid: "card-menu-delete", onClick: onDelete ?? (() => {}), danger: true },
    ];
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
          className="absolute right-0 top-full z-50 mt-1 w-44 overflow-hidden rounded-lg border border-gray-200 bg-white py-1 text-sm shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.testid}
              type="button"
              role="menuitem"
              data-testid={item.testid}
              onClick={run(item.onClick)}
              className={`block w-full whitespace-nowrap px-3 py-2 text-left ${
                item.danger ? "text-red-600 hover:bg-red-50" : "text-gray-700 hover:bg-gray-50"
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
