// Pure decision for "should Sentry initialise, and as which environment?" — shared
// by the client (instrumentation-client.ts) and server (instrumentation.ts) entry
// files so the logic is in one place and unit-testable.
//
// IMPORTANT: callers must pass values read via DIRECT `process.env.NEXT_PUBLIC_*`
// member access at the call site. Next only inlines literal `process.env.X`
// references into the client bundle; a helper that reads an env object would not
// be inlined and would read `undefined` in the browser. So this takes the already-
// resolved strings, not the env object.
export interface SentrySettings {
  dsn: string;
  environment: string;
}

export interface SentryEnvInput {
  dsn: string | undefined;
  /** "1" disables init even with a DSN — set by the Playwright webServer so
   *  automated tests never send (keeps the dev/preview/prod streams clean). */
  disabled?: string;
  /** Explicit override, e.g. a named per-developer environment. */
  environment?: string;
  /** Vercel's deploy environment: production | preview | development. */
  vercelEnv?: string;
  /** development (next dev) | production (next build) — last-resort default. */
  nodeEnv?: string;
}

export function resolveSentrySettings(input: SentryEnvInput): SentrySettings | null {
  if (!input.dsn) return null;
  if (input.disabled === "1") return null;
  const environment = input.environment || input.vercelEnv || input.nodeEnv || "development";
  return { dsn: input.dsn, environment };
}
