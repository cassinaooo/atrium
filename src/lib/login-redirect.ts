// Login-page redirect decisions. Pure module: no Next imports, unit-tested.

// Only same-origin RELATIVE paths are allowed as a post-login destination, so a
// crafted `?callbackUrl=` can't turn login into an open redirect. Rejects
// absolute URLs and protocol-relative "//evil.com".
export function safeInternalPath(raw: string | undefined): string | null {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return null;
  return raw;
}

// Where a SIGNED-IN visit to /login goes. The proxy never login-redirects a
// live session, so a signed-in /login hit is (almost) always browser-back from
// a deep-link landing (share /i/<short> → login → passage): honoring the
// callbackUrl there would forward-loop the user straight back to the page they
// pressed Back to leave. A share-link callback (/i/…) goes to the INBOX —
// that's where the claimed copy lives (owner ruling); anything else goes home.
// The one deliberate exception is the MCP connector's OAuth authorize resume
// (its grant must continue after sign-in), recognizable by its /api/oauth/
// target.
export function signedInRedirectTarget(callbackUrl: string | undefined): string {
  const target = safeInternalPath(callbackUrl);
  if (target && target.startsWith("/api/oauth/")) return target;
  if (target && (target === "/i" || target.startsWith("/i/"))) return "/inbox";
  return "/";
}
