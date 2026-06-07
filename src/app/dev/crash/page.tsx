import { notFound } from "next/navigation";

// Render per-request, not at build time: the DISABLE_AUTH gate below is a RUNTIME
// signal, and a build (where it's unset) would otherwise prerender this as a static
// 404 and bake that in regardless of the runtime env.
export const dynamic = "force-dynamic";

// Diagnostic-only route: throws during render so the error boundary (error.tsx)
// and its telemetry capture can be exercised by tests and verified by hand. It
// 404s in production so it can never be hit by real users — EXCEPT when
// DISABLE_AUTH is set, which only ever happens in local/CI test runs (never in a
// deployed env, see src/auth.ts) so the Playwright suite can exercise the boundary
// against a production build. Not linked anywhere.
export default function CrashPage() {
  const testMode = process.env.DISABLE_AUTH === "true";
  if (process.env.NODE_ENV === "production" && !testMode) notFound();
  throw new Error("Synthetic crash for error-boundary verification");
}
