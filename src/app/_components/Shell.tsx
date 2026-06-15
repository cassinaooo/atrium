"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, Inbox, ArchiveDown, Sliders } from "./icons";
import { brand } from "./brand";

// Consistent front-view line icons; the Archive glyph here is the SAME one used by
// the card/passage context menus, so the two never disagree.
const TABS = [
  { href: "/", label: brand.nav.home, Icon: Bookmark },
  { href: "/shared", label: brand.nav.shared, Icon: Inbox },
  { href: "/archive", label: brand.nav.archive, Icon: ArchiveDown },
  { href: "/settings", label: brand.nav.settings, Icon: Sliders },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className="screen">
      <header className="masthead">
        <Link href="/" className="wordmark" style={{ fontSize: 18 }}>
          {brand.name}
        </Link>
        <Link href="/settings" className="avatar" aria-label="Account">
          R
        </Link>
      </header>
      <main className="content">{children}</main>
      <nav className="tabbar">
        {TABS.map(({ href, label, Icon }) => {
          const active = href === "/" ? path === "/" : path.startsWith(href);
          return (
            <Link key={href} href={href} className="tab" data-active={active}>
              <Icon className="" />
              {label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
