// Server-side instrumentation entry point (Next.js file convention). Initialises
// Sentry for the Node and Edge runtimes and forwards uncaught request errors to
// it via the `onRequestError` hook. Shares the on/off + environment decision with
// the client via resolveSentrySettings, so without a DSN (or with the test
// kill-switch) it's a complete no-op.
import * as Sentry from "@sentry/nextjs";
import { resolveSentrySettings } from "@/lib/sentry-config";

export async function register(): Promise<void> {
  const settings = resolveSentrySettings({
    dsn: process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN,
    disabled: process.env.SENTRY_DISABLED ?? process.env.NEXT_PUBLIC_SENTRY_DISABLED,
    environment: process.env.SENTRY_ENVIRONMENT ?? process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT,
    vercelEnv: process.env.VERCEL_ENV,
    nodeEnv: process.env.NODE_ENV,
  });
  if (!settings) return;
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    Sentry.init({
      dsn: settings.dsn,
      environment: settings.environment,
      tracesSampleRate: 0.1,
      dataCollection: { userInfo: false, cookies: false },
    });
  }
}

// Next calls this for errors thrown in the App Router server (RSC, route
// handlers, etc.). Sentry's helper is itself a no-op when Sentry isn't
// initialised, so this is safe to export unconditionally.
export const onRequestError = Sentry.captureRequestError;
