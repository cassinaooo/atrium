import { cookies } from "next/headers";
import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { logger } from "@/lib/logger";
import { provisionUser } from "@/lib/provision-user";

const nextAuth = NextAuth({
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
  },
});

export const { handlers, signIn, signOut } = nextAuth;

// DISABLE_AUTH=true short-circuits the session check for local testing / Playwright.
// Never enable in production — see .env.example.
//
// Per-worker isolation for PARALLEL Playwright: the test fixture sets a `test-worker`
// cookie (`w0`, `w1`, …) so each worker resolves to its OWN seeded user
// (`test-user-w<N>`, see supabase/seed.sql), letting workers share one DB without
// delete-all collisions. Absent/invalid cookie → the default `test-user`. This is
// gated behind DISABLE_AUTH, so it can only ever apply to local/CI test runs.
function testSession(id: string) {
  return {
    user: { id, name: "Test", email: `${id}@test.com`, image: null },
    expires: "9999-12-31T23:59:59.999Z",
  } as unknown as Awaited<ReturnType<typeof nextAuth.auth>>;
}

async function disabledAuthSession() {
  let worker: string | undefined;
  try {
    worker = (await cookies()).get("test-worker")?.value;
  } catch {
    /* cookies() is only available in a request scope — fall back to the default user */
  }
  const id = worker && /^w\d+$/.test(worker) ? `test-user-${worker}` : "test-user";
  return testSession(id);
}

export const auth: typeof nextAuth.auth = (
  process.env.DISABLE_AUTH === "true" ? disabledAuthSession : nextAuth.auth
) as typeof nextAuth.auth;
