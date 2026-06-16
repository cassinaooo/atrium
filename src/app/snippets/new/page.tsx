import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect } from "next/navigation";
import AppHeader from "@/components/AppHeader";
import SnippetEditor from "@/components/SnippetEditor";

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
