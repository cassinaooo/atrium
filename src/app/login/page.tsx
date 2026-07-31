import Link from "next/link";
import { signIn } from "@/auth";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import { authErrorMessage } from "@/lib/auth-error";
import { safeInternalPath, signedInRedirectTarget } from "@/lib/login-redirect";
import LoginBackGuard from "@/components/LoginBackGuard";

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; callbackUrl?: string }>;
}) {
  // The MCP connector's OAuth flow (src/mcpauth.ts signInUrl) sends an
  // unauthenticated /authorize hit here with ?callbackUrl=<authorize URL> so the
  // grant can resume after sign-in. Ordinary logins have no callbackUrl.
  const { error, callbackUrl } = await searchParams;
  const target = safeInternalPath(callbackUrl);

  // Signed-in visits are (almost always) browser-back from a deep-link landing
  // — they go HOME, not back into the callbackUrl forward-loop; the MCP OAuth
  // authorize resume is the one exception. See signedInRedirectTarget.
  const session = await auth();
  if (session?.user) redirect(signedInRedirectTarget(callbackUrl));

  // Auth.js redirects callback failures here as ?error=<code> (pages.error in
  // src/auth.config.ts). Surface a friendly retry banner instead of a 500.
  const errorMessage = authErrorMessage(error);

  return (
    <div className="landing">
      {/* Re-runs the signed-in redirect above when this page is restored from
          the bfcache (browser-back), which skips the server render entirely. */}
      <LoginBackGuard />
      <div className="landing-hero" style={{ alignItems: "center", textAlign: "center" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/app/atrium-mark.svg" alt="" width={52} height={52} style={{ marginBottom: 10 }} />
        <div className="wordmark" style={{ fontSize: 22, letterSpacing: "0.06em" }}>Atrium</div>
        {/* The landing page's tagline, verbatim — one voice at both doors. */}
        <h1 className="landing-tag" style={{ textAlign: "center", fontSize: 24, marginBottom: 28 }}>
          Listen to the things you meant to read.
        </h1>
        {errorMessage && (
          <p
            role="alert"
            style={{
              color: "var(--danger, #b3261e)",
              fontSize: 14,
              marginBottom: 20,
              maxWidth: 320,
            }}
          >
            {errorMessage}
          </p>
        )}
        <form
          style={{ width: "100%", maxWidth: 320 }}
          action={async () => {
            "use server";
            await signIn("google", { redirectTo: target ?? "/app" });
          }}
        >
          <button
            type="submit"
            className="btn btn-ghost btn-block btn-lg"
            style={{ gap: 12 }}
          >
            <svg viewBox="0 0 48 48" style={{ width: 18, height: 18 }}>
              <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.2l6.7-6.7C35.7 2.5 30.2 0 24 0 14.7 0 6.7 5.4 2.8 13.3l7.8 6C12.4 13.2 17.7 9.5 24 9.5z"/>
              <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.2-.4-4.7H24v8.9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4 7.1-10 7.1-17.2z"/>
              <path fill="#FBBC05" d="M10.6 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.8-6A23.9 23.9 0 0 0 0 24c0 3.8.9 7.5 2.5 10.7l8.1-6z"/>
              <path fill="#34A853" d="M24 48c6.2 0 11.5-2 15.3-5.5l-7.5-5.8c-2.1 1.4-4.7 2.3-7.8 2.3-6.3 0-11.6-4.2-13.5-9.9l-8.1 6C6.7 42.6 14.7 48 24 48z"/>
            </svg>
            Continue with Google
          </button>
        </form>
        {/* Legal consent, surfaced at the point of sign-in. Google's OAuth
            verification requires a reachable, linked Privacy Policy; we link the
            Terms of Service alongside it. Both are app routes (Next prefixes the
            /app basePath). */}
        <p
          className="login-legal"
          style={{
            maxWidth: 320,
            marginTop: 22,
            fontSize: 12.5,
            lineHeight: 1.6,
            color: "var(--ink-soft)",
            textAlign: "center",
          }}
        >
          By continuing, you agree to our{" "}
          <Link href="/terms">Terms of Service</Link> and{" "}
          <Link href="/privacy">Privacy Policy</Link>.
        </p>
      </div>
    </div>
  );
}
