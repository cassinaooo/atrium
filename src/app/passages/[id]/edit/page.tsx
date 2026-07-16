import { Suspense } from "react";
import { auth } from "@/auth";
import { redirect, notFound } from "next/navigation";
import { getSnippet } from "@/lib/snippets-db";
import AppHeader from "@/components/AppHeader";
import SnippetEditor from "@/components/SnippetEditor";

export default async function EditSnippetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { id } = await params;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) notFound();

  return (
    <div className="screen">
      <AppHeader back section="Edit Passage" />
      <main className="content">
        <Suspense>
          <SnippetEditor
            initial={{
              id: snippet.id,
              title: snippet.title,
              body_markdown: snippet.body_markdown,
              speech_text: snippet.speech_text,
              refined_markdown: snippet.refined_markdown,
              raw_html: snippet.raw_html,
            }}
          />
        </Suspense>
      </main>
    </div>
  );
}
