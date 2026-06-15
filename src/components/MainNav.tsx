"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bookmark, Inbox, ArchiveDown, Sliders } from "./atrium-icons";

// Bottom (thumb-reachable) primary navigation — four tabs. The merged
// "Collection" home (links + snippets in one list) replaces the old separate
// Links/Snippets tabs; "Inbox" relabels the shared-with-me route (the /shared
// concept is unchanged). Settings is now a primary tab. Icons are the consistent
// front-view line set; the Archive glyph matches the card context-menu archive
// icon. data-testids are preserved (tab-active = the home/Collection tab).
const TABS = [
  { href: "/", label: "Collection", testid: "tab-active", Icon: Bookmark },
  { href: "/shared", label: "Inbox", testid: "tab-shared", Icon: Inbox },
  { href: "/archive", label: "Archive", testid: "tab-archive", Icon: ArchiveDown },
  { href: "/settings", label: "Settings", testid: "tab-settings", Icon: Sliders },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

export default function MainNav() {
  const pathname = usePathname();

  return (
    <nav className="tabbar" aria-label="Primary">
      {TABS.map(({ href, label, testid, Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            data-testid={testid}
            data-active={active}
            aria-current={active ? "page" : undefined}
            className="tab"
          >
            <Icon />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
