"use client";

import { usePathname } from "next/navigation";

// The page title is merged into the masthead as "Atrium · {Section}". On the tab
// screens the section is derived from the route (so the shared, persistent
// masthead can update it without remounting); detail screens pass it explicitly.
const BRAND = "Atrium";

function sectionForPath(pathname: string): string {
  if (pathname === "/") return "Collection";
  if (pathname.startsWith("/shared")) return "Inbox";
  if (pathname.startsWith("/archive")) return "Archive";
  if (pathname.startsWith("/settings")) return "Settings";
  return "";
}

export default function MastheadTitle({ section }: { section?: string }) {
  const pathname = usePathname();
  const label = section ?? sectionForPath(pathname);
  return (
    <span className="masthead-brand">
      <span className="wordmark" style={{ fontSize: 18 }}>
        {BRAND}
      </span>
      {label && (
        <>
          <span className="dot" />
          <span className="masthead-section" data-testid="masthead-section">
            {label}
          </span>
        </>
      )}
    </span>
  );
}
