"use client"; // Error boundaries must be Client Components.

// Segment-level error boundary for the app. Catches render errors in the page
// tree (below the root layout, so the MiniPlayer/nav chrome stays mounted),
// reports them to Sentry through the telemetry seam, and shows a recoverable
// fallback. Next 16 passes `unstable_retry` (not the old `reset`) — see
// node_modules/next/dist/docs/01-app/01-getting-started/10-error-handling.md
import { useEffect } from "react";
import { captureError } from "@/lib/telemetry";

export default function ErrorBoundary({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    captureError(error, { boundary: "segment", digest: error.digest ?? null });
  }, [error]);

  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center gap-4 p-8 text-center">
      <h2 className="text-lg font-semibold text-gray-900">Something went wrong</h2>
      <p className="text-sm text-gray-500">This screen hit an unexpected error. It’s been logged.</p>
      <button
        type="button"
        onClick={() => unstable_retry()}
        className="rounded-full bg-blue-600 px-5 py-2 text-sm font-medium text-white active:bg-blue-700"
      >
        Try again
      </button>
    </div>
  );
}
