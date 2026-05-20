import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { createClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!
);

const nextAuth = NextAuth({
  providers: [Google],
  callbacks: {
    async signIn({ user, account }) {
      if (account?.provider !== "google") return false;

      // Upsert user in our DB
      const { error } = await supabase.from("users").upsert(
        {
          google_id: account.providerAccountId,
          email: user.email!,
          name: user.name,
          avatar_url: user.image,
        },
        { onConflict: "google_id" }
      );

      if (error) {
        logger.error("auth.upsert_failed", { code: error.code });
        return false;
      }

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
  },
});

export const { handlers, signIn, signOut } = nextAuth;

// DISABLE_AUTH=true short-circuits the session check for local testing / Playwright.
// Never enable in production — see .env.example.
const TEST_SESSION = {
  user: { id: "test-user", name: "Test", email: "test@test.com", image: null },
  expires: "9999-12-31T23:59:59.999Z",
} as unknown as Awaited<ReturnType<typeof nextAuth.auth>>;

export const auth: typeof nextAuth.auth = (
  process.env.DISABLE_AUTH === "true"
    ? (async () => TEST_SESSION)
    : nextAuth.auth
) as typeof nextAuth.auth;
