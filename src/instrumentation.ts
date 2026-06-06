// Server-side instrumentation entry point (Next.js file convention). Initialises
// Sentry for the Node and Edge runtimes and forwards uncaught request errors to
// it via the `onRequestError` hook. Like the client side this is gated on a DSN,
// so without one configured it's a complete no-op.
import * as Sentry from "@sentry/nextjs";

export async function register(): Promise<void> {
  const dsn = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    Sentry.init({
      dsn,
      environment: process.env.VERCEL_ENV ?? process.env.NODE_ENV,
      tracesSampleRate: 0.1,
      sendDefaultPii: false,
      enableLogs: true,
    });
  }
}

// Next calls this for errors thrown in the App Router server (RSC, route
// handlers, etc.). Sentry's helper is itself a no-op when Sentry isn't
// initialised, so this is safe to export unconditionally.
export const onRequestError = Sentry.captureRequestError;
