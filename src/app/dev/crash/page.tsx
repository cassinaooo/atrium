import { notFound } from "next/navigation";

// Diagnostic-only route: throws during render so the error boundary (error.tsx)
// and its telemetry capture can be exercised by tests and verified by hand. It
// 404s in production so it can never be hit by real users. Not linked anywhere.
export default function CrashPage() {
  if (process.env.NODE_ENV === "production") notFound();
  throw new Error("Synthetic crash for error-boundary verification");
}
