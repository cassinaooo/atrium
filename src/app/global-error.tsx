"use client"; // Error boundaries must be Client Components.

// Root error boundary — catches errors thrown in the root layout itself (where
// the segment-level error.tsx can't reach). It replaces the whole document, so
// it must render its own <html>/<body>. Reports to Sentry via the telemetry seam.
import { useEffect } from "react";
import { captureError } from "@/lib/telemetry";

export default function GlobalError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    captureError(error, { boundary: "global", digest: error.digest ?? null });
  }, [error]);

  return (
    <html lang="en">
      <body>
        <div style={{ display: "flex", minHeight: "100vh", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, padding: 32, textAlign: "center", fontFamily: "system-ui, sans-serif" }}>
          <h2 style={{ fontSize: 18, fontWeight: 600 }}>Something went wrong</h2>
          <p style={{ fontSize: 14, color: "#6b7280" }}>The app hit an unexpected error. It’s been logged.</p>
          <button
            type="button"
            onClick={() => unstable_retry()}
            style={{ borderRadius: 9999, background: "#2563eb", color: "white", padding: "8px 20px", fontSize: 14, fontWeight: 500, border: "none" }}
          >
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
