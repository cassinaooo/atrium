// Pure decision for "should PostHog initialise, and with which project + host?" —
// shared by the client (instrumentation-client.ts) and the server seam
// (telemetry-server.ts) so the on/off logic lives in one unit-testable place,
// exactly like resolveSentrySettings.
//
// Token-by-environment is NOT branched in code: Vercel injects the correct PUBLIC
// project token into NEXT_PUBLIC_POSTHOG_KEY per deploy target (prod → prod token,
// preview → preview token, local/CI → dev token), the same way NEXT_PUBLIC_SENTRY_DSN
// is wired. So this resolver only decides on/off + fills the host default.
//
// IMPORTANT (client): callers MUST pass values read via DIRECT `process.env.NEXT_PUBLIC_*`
// member access at the call site — Next only inlines literal `process.env.X` references
// into the client bundle, so a helper reading an env object would read `undefined` in
// the browser. This takes already-resolved strings, not the env object.
export interface PosthogSettings {
  key: string;
  host: string;
}

export interface PosthogEnvInput {
  /** The PUBLIC per-env project capture token (phc_…). Absent ⇒ PostHog off. */
  key: string | undefined;
  /** Ingest host; defaults to PostHog US Cloud. */
  host?: string;
  /** "1" force-disables even with a key — set by the Playwright webServer so
   *  automated tests never pollute the Dev project (mirrors NEXT_PUBLIC_SENTRY_DISABLED). */
  disabled?: string;
}

const DEFAULT_HOST = "https://us.i.posthog.com";

export function resolvePosthogSettings(input: PosthogEnvInput): PosthogSettings | null {
  if (!input.key) return null;
  if (input.disabled === "1") return null;
  return { key: input.key, host: input.host || DEFAULT_HOST };
}
