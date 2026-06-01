"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

// Three-tab primary navigation. Links (the reading list) and Archive live on
// their own routes alongside Snippets. Tabs are real links (full URL routing) —
// the data-testids are preserved from the previous in-page view toggle so
// existing flows keep working.
const TABS = [
  { href: "/", label: "Links", testid: "tab-active" },
  { href: "/snippets", label: "Snippets", testid: "tab-snippets" },
  { href: "/archive", label: "Archive", testid: "tab-archive" },
  { href: "/shared", label: "Shared", testid: "tab-shared" },
] as const;

function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(href + "/");
}

export default function MainNav() {
  const pathname = usePathname();

  return (
    <div className="bg-white border-b border-gray-200 px-4">
      <div className="flex max-w-2xl mx-auto">
        {TABS.map((tab) => {
          const active = isActive(pathname, tab.href);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              data-testid={tab.testid}
              className={`py-2.5 px-4 text-sm font-medium border-b-2 transition-colors ${
                active
                  ? "border-blue-500 text-blue-600"
                  : "border-transparent text-gray-500 hover:text-gray-700"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
