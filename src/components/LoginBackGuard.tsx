"use client";

import { useEffect } from "react";

// A bfcache-restored /login page skips the server render entirely — so the
// signed-in redirect in the page component never runs, and browser-back from a
// deep-link landing (share /i/<short> → login → passage) re-shows a stale
// login screen to an authenticated user. On a persisted pageshow, reload: the
// fresh server render re-decides (session → home, per signedInRedirectTarget).
// No-op on normal loads and for genuinely signed-out visitors (the reload just
// re-renders login).
export default function LoginBackGuard() {
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  return null;
}
