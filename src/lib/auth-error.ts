// Map an Auth.js error code (arriving as `?error=<code>` on /login — see
// `pages.error` in src/auth.config.ts) to a friendly, retry-oriented banner.
// Returns null when there is no error, so the login page shows no banner.
//
// Auth.js only surfaces a small, client-safe set of codes; everything else
// (incl. the InvalidCheck / CallbackRouteError from a cleared PKCE/state cookie,
// which used to 500) collapses to "Configuration". All paths land on a retry
// message — we never expose internal failure detail to the user, but the real
// error is still logged server-side by Auth.js.
export function authErrorMessage(code: string | null | undefined): string | null {
  if (!code) return null;
  switch (code) {
    case "AccessDenied":
      return "You don't have access with that account. Try a different Google account.";
    case "Verification":
      return "That sign-in link has expired. Please try signing in again.";
    case "Configuration":
    default:
      return "Something went wrong signing you in. Please try again.";
  }
}
