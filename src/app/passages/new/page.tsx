import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import SnippetEditor from "@/components/SnippetEditor";

// Authenticated page rendering the server-side AppHeader (which fetches the user
// profile). Force dynamic so it's never SSG'd at build — under DISABLE_AUTH
// (preview builds) the stubbed auth() otherwise lets Next prerender it, hitting
// the DB before DATABASE_URL exists. See (tabs)/layout.tsx + AGENTS.md.
export const dynamic = "force-dynamic";

export default async function NewSnippetPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <div className="screen">
      <AppHeader back section="New Passage" />
      <main className="content">
        {/* SnippetEditor uses useSearchParams (?draft=…) so it needs a Suspense
            boundary. */}
        <Suspense>
          <SnippetEditor />
        </Suspense>
      </main>
    </div>
  );
}
