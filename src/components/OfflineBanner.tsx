"use client";

import { useOnline } from "@/hooks/useOnline";

// A slim, fixed banner shown whenever the device is offline, so a failed
// (non-downloaded) read has a visible explanation and downloaded passages read
// without one. Keyed solely on navigator.onLine via the useOnline seam; renders
// nothing while online, so it has no cost on the common path.
export default function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="offline-banner"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        zIndex: 60, // above sheets/menus so it's always legible
        padding: "calc(env(safe-area-inset-top) + 6px) 12px 6px",
        textAlign: "center",
        fontSize: 13,
        fontWeight: 500,
        color: "var(--paper)",
        background: "var(--ink)",
      }}
    >
      You’re offline — downloaded passages are available
    </div>
  );
}
