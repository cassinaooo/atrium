"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dots, Share, ArchiveDown, Trash } from "./atrium-icons";

// One menu item. Cards either use the default Share/Archive/Delete set or pass
// a custom `actions` list (the Inbox uses Accept/Reject).
export interface CardAction {
  label: string;
  testid: string;
  onClick: () => void;
  // Renders in red (destructive).
  danger?: boolean;
  // Optional leading glyph.
  icon?: ReactNode;
}

// The 3-dots overflow menu on a card. Holds the actions that used to live on
// swipe / long-press (archive, delete, share) — moving them here fixes the iOS
// gesture conflict where a hold could mean reorder OR share. Hold is now
// reorder-only; this menu is the single discoverable path for card actions.
// Every list view (Collection / Archive / Inbox) routes its card actions through
// this one component so they look and behave identically.
//
// Each card wires its own handlers from its context. The button + menu stop
// pointer/click propagation so opening the menu never also opens the card.
export default function CardActionsMenu({
  onShare,
  onArchive,
  onDelete,
  archiveLabel = "Archive",
  actions,
  presentational = false,
}: {
  onShare?: () => void;
  onArchive?: () => void;
  onDelete?: () => void;
  // "Archive" in active views, "Restore" in the Archive tab.
  archiveLabel?: string;
  // Custom action set; when provided it replaces the default Share/Archive/
  // Delete trio (used by the Inbox for Accept/Reject).
  actions?: CardAction[];
  // Pointer-only mode: hide the whole control from assistive tech + the tab order
  // (aria-hidden + tabIndex=-1) when the card is meant to be a single screen-reader
  // stop and these actions are reachable elsewhere (the passage's reading view).
  // Sighted pointer users are unaffected. See CollectionRow.
  presentational?: boolean;
}) {
  const items: CardAction[] =
    actions ?? [
      { label: "Share", testid: "card-menu-share", onClick: onShare ?? (() => {}), icon: <Share /> },
      { label: archiveLabel, testid: "card-menu-archive", onClick: onArchive ?? (() => {}), icon: <ArchiveDown /> },
      { label: "Delete", testid: "card-menu-delete", onClick: onDelete ?? (() => {}), danger: true, icon: <Trash /> },
    ];
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on any outside pointerdown.
  useEffect(() => {
    if (!open) return;
    function onDocPointerDown(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onDocPointerDown);
    return () => document.removeEventListener("pointerdown", onDocPointerDown);
  }, [open]);

  // On open, move focus to the first menu item (keyboard/SR users).
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  // Close + return focus to the trigger.
  function closeToTrigger() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  // Escape closes; Up/Down move between items (roving focus).
  function onMenuKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      e.stopPropagation();
      closeToTrigger();
      return;
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (!els.length) return;
    const i = els.indexOf(document.activeElement as HTMLElement);
    const next = e.key === "ArrowDown" ? (i + 1) % els.length : (i - 1 + els.length) % els.length;
    els[next].focus();
  }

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
    <div
      ref={ref}
      className="relative"
      style={{ flex: "0 0 auto" }}
      onPointerDown={swallow}
      onClick={swallow}
      aria-hidden={presentational || undefined}
    >
      <button
        ref={triggerRef}
        type="button"
        data-testid="card-menu-button"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={open}
        tabIndex={presentational ? -1 : undefined}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        className="icon-btn"
      >
        <Dots />
      </button>

      {open && (
        <div ref={menuRef} role="menu" data-testid="card-menu" className="menu" onKeyDown={onMenuKeyDown}>
          {items.map((item) => (
            <button
              key={item.testid}
              type="button"
              role="menuitem"
              data-testid={item.testid}
              onClick={run(item.onClick)}
              className={item.danger ? "danger" : undefined}
            >
              {item.icon}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
