import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import { createClient } from "@supabase/supabase-js";

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SECRET_KEY!
);

export const { handlers, signIn, signOut, auth } = NextAuth({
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
        console.error("[auth] Supabase upsert failed:", JSON.stringify(error));
        return false;
      }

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
