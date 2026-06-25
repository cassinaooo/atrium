"use client";

import { useEffect, useRef } from "react";
import { useOnline } from "@/hooks/useOnline";

// A slim banner shown whenever the device is offline, so a failed (non-downloaded)
// read has a visible explanation. It's an IN-FLOW sticky strip at the very top of
// the document (not a fixed overlay), so it pushes the page — including the sticky
// `.masthead` top bars — down instead of covering them. The `is-offline` class on
// <html> drives the masthead's sticky-top offset (see globals.css). Renders nothing
// while online, so it has no cost or layout effect on the common path.
export default function OfflineBanner() {
  const online = useOnline();
  const bannerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("is-offline", !online);

    // The masthead sticks just below the banner via `--masthead-top`. The CSS
    // default (`--offline-banner-h`, a single-line estimate) is right only while
    // the banner is one line; on narrow viewports (e.g. the Fold cover screen) the
    // text WRAPS and the banner grows taller, so a hardcoded offset leaves the
    // sticky banner (z-61) overlapping the sticky masthead (z-30) and covering its
    // title on scroll. Measure the banner's REAL height and pin the offset to it.
    if (online) {
      root.style.removeProperty("--masthead-top");
      return () => root.classList.remove("is-offline");
    }
    const el = bannerRef.current;
    if (!el) return () => root.classList.remove("is-offline");
    const sync = () => root.style.setProperty("--masthead-top", `${el.offsetHeight}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty("--masthead-top");
      root.classList.remove("is-offline");
    };
  }, [online]);

  if (online) return null;
  return (
    <div
      ref={bannerRef}
      className="offline-banner"
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
    >
      You’re offline — downloaded passages are available
    </div>
  );
}
