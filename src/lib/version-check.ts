// Client-freshness: detect that a returning/open client is running an OLD build
// after a new deploy and force a one-time reload onto the new one.
//
// Why this is needed even though the service worker caches nothing: the app shell
// HTML references content-hashed /_next/static chunks, and a long-lived PWA/tab
// session (or a bfcache restore) keeps executing the old shell indefinitely — no
// network fetch happens, so cache headers can't help. We instead compare the build
// id baked into the running client against the one the live server reports
// (/api/version) and reload on a mismatch.

/**
 * The build id baked into the CURRENTLY-RUNNING client bundle. On Vercel this is
 * the deployment id, inlined at build time via NEXT_PUBLIC_BUILD_ID (see
 * next.config.ts `env`). "dev" locally / on tokenless builds → freshness is inert.
 */
export const RUNNING_BUILD_ID: string = process.env.NEXT_PUBLIC_BUILD_ID || "dev";

/**
 * Resolve the live deployment's build id from a runtime env bag (server side, for
 * /api/version). Prefers the runtime VERCEL_DEPLOYMENT_ID — it always reflects the
 * deployment actually serving the request — then the inlined build id, then the
 * commit sha. "dev" when nothing is set so local clients never reload.
 */
export function resolveBuildId(
  env: Record<string, string | undefined> = process.env
): string {
  return (
    env.VERCEL_DEPLOYMENT_ID ||
    env.NEXT_PUBLIC_BUILD_ID ||
    env.VERCEL_GIT_COMMIT_SHA ||
    "dev"
  );
}

/**
 * Decide whether an open/returning client should force a one-time reload to pick
 * up a new deployment.
 *
 * @param running           the build id this client booted with (RUNNING_BUILD_ID)
 * @param latest            the build id the live server reports (/api/version)
 * @param alreadyReloadedFor the latest-id we've already reloaded for this session
 *                           (persisted in sessionStorage) — guards against a flaky
 *                           /api/version bouncing the user in a reload loop
 *
 * Never reloads when an id is unknown, when either side is the "dev" sentinel, when
 * the ids match, or when we've already reloaded for this exact latest id.
 */
export function shouldReload(
  running: string | null | undefined,
  latest: string | null | undefined,
  alreadyReloadedFor?: string | null
): boolean {
  if (!running || !latest) return false;
  if (running === "dev" || latest === "dev") return false;
  if (running === latest) return false;
  if (alreadyReloadedFor && alreadyReloadedFor === latest) return false;
  return true;
}
