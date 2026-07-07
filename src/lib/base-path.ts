// The app lives under a base path ("/app") so the apex of atriumreader.com can
// serve the separately-deployed static landing page (see
// docs/landing-page-deploy.md). Next auto-prefixes <Link>/router navigations,
// but NOT raw fetch()/audio-src/EventSource/serviceWorker URLs — those go
// through withBase(). ONE seam, mirroring the apiFetch convention: prefix here,
// never at call sites.
//
// NEXT_PUBLIC_BASE_PATH is inlined at build time from next.config.ts (the same
// constant that feeds `basePath`), so client and server always agree.
export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** Prefix a root-relative path with the app's base path (idempotent). */
export function withBase(path: string): string {
  if (!BASE_PATH) return path;
  if (!path.startsWith("/")) return path; // relative/absolute-URL inputs untouched
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path}`;
}
