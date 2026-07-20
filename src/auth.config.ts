import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import { logger } from "@/lib/logger";
import { provisionUser } from "@/lib/provision-user";
import { readAttributionCookie } from "@/lib/attribution-server";

// The plain Auth.js config, split out from `src/auth.ts` (which calls NextAuth()
// with it) so it can be exercised directly against the @auth/core engine in tests
// without pulling the next-auth framework wrapper (its bare `next/server` import
// breaks under vitest's node resolver).
//
// `pages.error: "/app/login"` is the OAuth-resilience fix: on a callback failure
// (e.g. a cleared PKCE/state cookie → InvalidCheck) Auth.js redirects to the
// configured error page with `?error=<code>`. Without it the default
// `/api/auth/error` page is used, which renders a 500 in prod. Routing the error
// back to our own `/login` (a 200 page that reads `?error=` and shows a retry
// banner) makes auth errors self-heal instead of white-screening.
export const authConfig: NextAuthConfig = {
  // The app is served under Next's basePath /app, so the Auth.js endpoints are
  // EXTERNALLY at /app/api/auth/* — but Next STRIPS the basePath before the
  // route handler runs, so Auth.js itself sees /api/auth/* and its basePath
  // must stay the default "/api/auth" (setting "/app/api/auth" made action
  // parsing throw → every auth endpoint answered 400 "Bad request.", incl. the
  // Google callback — the launch-day sign-in outage). The Google-console
  // redirect URI stays AUTH_REDIRECT_PROXY_URL (…/api/auth); the /api/:path*
  // 308 in next.config bridges the callback onto the moved handler.
  basePath: "/api/auth",
  // prompt=select_account: always show Google's account chooser instead of
  // silently reusing the browser's default account (authuser=0). Without it a
  // multi-account user can NEVER pick which identity signs in — discovered in
  // pairwise testing when sign-in silently landed on the wrong account.
  providers: [Google({ authorization: { params: { prompt: "select_account" } } })],
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider !== "google") return false;

      // Upsert the user and claim any shares queued for their email. The
      // attribution cookie (utm_*/ref/code stashed by src/proxy.ts) rides in
      // on this same request — the callback runs inside the /api/auth route
      // handler, so the cookie store is in scope; null outside one.
      const ok = await provisionUser(
        {
          googleId: account.providerAccountId,
          email: user.email!,
          name: user.name,
          image: user.image,
        },
        await readAttributionCookie()
      );
      if (!ok) return false;

      logger.info("auth.sign_in", { provider: "google" });
      return true;
    },

    async session({ session, token }) {
      if (token.sub) {
        session.user.id = token.sub; // google_id
      }
      return session;
    },

    async jwt({ token, account }) {
      if (account) {
        token.sub = account.providerAccountId;
      }
      return token;
    },
  },
  pages: {
    signIn: "/login",
    // Land auth errors on our own page (200 + retry banner), never the default
    // /api/auth/error (500 in prod). See the module doc-comment above.
    error: "/app/login",
  },
};
