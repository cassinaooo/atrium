"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import { avatarInitial } from "@/lib/display-name";

// Avatar button: the user's Google profile photo when available, falling back to
// a graphite initials circle (the Atrium `.avatar`). Tapping it opens a small
// menu: Settings, Sign off.
export default function UserMenu({
  name,
  avatarUrl,
  signOutAction,
}: {
  name: string;
  avatarUrl?: string | null;
  signOutAction: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // On open, focus the first item; keyboard nav + Escape-to-close-and-restore.
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [open]);

  function onMenuKeyDown(e: React.KeyboardEvent) {
    if (e.key === "Escape") {
      setOpen(false);
      triggerRef.current?.focus();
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

  return (
    <div className="relative" ref={ref} style={{ flex: "0 0 auto" }}>
      <button
        ref={triggerRef}
        type="button"
        data-testid="user-avatar"
        // Name the account it belongs to, not a bare "User menu" — the tester
        // couldn't tell whose menu it was (a11y UX walkthrough, ~01:54).
        aria-label={`Account menu for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="avatar"
        style={{ overflow: "hidden", border: "none", padding: 0 }}
      >
        {avatarUrl ? (
          // Plain <img> (not next/image) so we don't need remotePatterns config
          // for the Google photo CDN. no-referrer avoids 403s from lh3.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            referrerPolicy="no-referrer"
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        ) : (
          avatarInitial(name)
        )}
      </button>

      {open && (
        <div ref={menuRef} role="menu" data-testid="user-menu" className="menu" onKeyDown={onMenuKeyDown}>
          <Link
            href="/settings"
            role="menuitem"
            data-testid="menu-settings"
            onClick={() => setOpen(false)}
          >
            Settings
          </Link>
          <div className="sep" />
          <form action={signOutAction}>
            <button type="submit" role="menuitem" data-testid="menu-signout" style={{ width: "100%" }}>
              Sign off
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
