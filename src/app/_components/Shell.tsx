"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Shelf, Inbox, Box, Gear } from "./icons";

const TABS = [
  { href: "/", label: "Shelf", Icon: Shelf },
  { href: "/shared", label: "Shared", Icon: Inbox },
  { href: "/archive", label: "Archive", Icon: Box },
  { href: "/settings", label: "Study", Icon: Gear },
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <div className="screen">
      <header className="masthead">
        <Link href="/" className="wordmark" style={{ fontSize: 18 }}>
          Lectern
        </Link>
        <Link href="/settings" className="avatar" aria-label="Your study">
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
