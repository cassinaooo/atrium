"use client";

import Link from "next/link";
import { useState, useRef, useEffect } from "react";
import { avatarInitial } from "@/lib/display-name";

// Avatar button: the user's Google profile photo when available, falling back
// to an initials circle. Tapping it opens a small menu: Settings, Sign off.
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

  useEffect(() => {
    if (!open) return;
    function onDown(e: PointerEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        data-testid="user-avatar"
        aria-label="User menu"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 w-9 items-center justify-center overflow-hidden rounded-full bg-blue-600 text-sm font-semibold text-white select-none active:bg-blue-700"
      >
        {avatarUrl ? (
          // Plain <img> (not next/image) so we don't need remotePatterns config
          // for the Google photo CDN. no-referrer avoids 403s from lh3.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={avatarUrl}
            alt=""
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
        ) : (
          avatarInitial(name)
        )}
      </button>

      {open && (
        <div
          role="menu"
          data-testid="user-menu"
          className="absolute right-0 mt-2 w-44 overflow-hidden rounded-xl border border-gray-200 bg-white py-1 shadow-lg z-50"
        >
          <Link
            href="/settings"
            role="menuitem"
            data-testid="menu-settings"
            onClick={() => setOpen(false)}
            className="block px-4 py-2.5 text-sm text-gray-700 hover:bg-gray-50"
          >
            Settings
          </Link>
          <form action={signOutAction}>
            <button
              type="submit"
              role="menuitem"
              data-testid="menu-signout"
              className="block w-full px-4 py-2.5 text-left text-sm text-gray-700 hover:bg-gray-50"
            >
              Sign off
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
