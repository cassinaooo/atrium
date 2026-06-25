"use client";

import { useEffect } from "react";
import { useOnline } from "@/hooks/useOnline";

// A slim banner shown whenever the device is offline, so a failed (non-downloaded)
// read has a visible explanation. It's an IN-FLOW sticky strip at the very top of
// the document (not a fixed overlay), so it pushes the page — including the sticky
// `.masthead` top bars — down instead of covering them. The `is-offline` class on
// <html> drives the masthead's sticky-top offset (see globals.css). Renders nothing
// while online, so it has no cost or layout effect on the common path.
export default function OfflineBanner() {
  const online = useOnline();

  useEffect(() => {
    const el = document.documentElement;
    el.classList.toggle("is-offline", !online);
    return () => el.classList.remove("is-offline");
  }, [online]);

  if (online) return null;
  return (
    <div className="offline-banner" role="status" aria-live="polite" data-testid="offline-banner">
      You’re offline — downloaded passages are available
    </div>
  );
}
