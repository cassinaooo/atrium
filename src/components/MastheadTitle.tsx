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

// `brand` (default true) shows "Atrium · {Section}". On detail screens — which
// already have a back button on the left — pass brand={false} so the bar shows
// just the section as the title (no redundant "Atrium").
export default function MastheadTitle({
  section,
  brand = true,
}: {
  section?: string;
  brand?: boolean;
}) {
  const pathname = usePathname();
  const label = section ?? sectionForPath(pathname);

  if (!brand) {
    return (
      <span className="wordmark masthead-section" data-testid="masthead-section" style={{ fontSize: 18, color: "var(--ink)" }}>
        {label}
      </span>
    );
  }

  return (
    // Wayfinding CHROME, not the page heading. On tab screens the section it shows
    // ("Atrium · Collection") duplicates the page's own sr-only <h1> and the bottom
    // nav's aria-current, so a screen reader would announce "Collection" twice. Mark
    // it aria-hidden so the heading is heard once — the tester's "don't read the
    // collection text on the masthead itself" (a11y UX walkthrough, ~03:32). Detail
    // screens (brand=false) keep it announced: there it IS the screen's title.
    <span className="masthead-brand" data-testid="masthead-title" aria-hidden="true">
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
