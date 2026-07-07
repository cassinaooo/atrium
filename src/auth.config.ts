import type { NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import { logger } from "@/lib/logger";
import { provisionUser } from "@/lib/provision-user";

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
  // The app is served under basePath /app (see next.config.ts), so the Auth.js
  // endpoints live at /app/api/auth/*. The Google-console redirect URI stays the
  // root AUTH_REDIRECT_PROXY_URL (/api/auth) — a 308 in next.config bridges the
  // callback onto the moved handler, so no console change is needed.
  basePath: "/app/api/auth",
  providers: [Google],
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider !== "google") return false;

      // Upsert the user and claim any shares queued for their email.
      const ok = await provisionUser({
        googleId: account.providerAccountId,
        email: user.email!,
        name: user.name,
        image: user.image,
      });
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
