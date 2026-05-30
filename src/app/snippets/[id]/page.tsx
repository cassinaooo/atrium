import { auth } from "@/auth";
import { redirect, notFound } from "next/navigation";
import { getSnippet } from "@/lib/snippets-db";
import { renderMarkdownToSafeHtml } from "@/lib/render-markdown";
import AppHeader from "@/components/AppHeader";
import SnippetView from "@/components/SnippetView";

export default async function SnippetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/login");

  const { id } = await params;
  const snippet = await getSnippet(session.user.id, id);
  if (!snippet) notFound();

  // Markdown -> sanitized HTML happens here, on the server. raw_html is never
  // rendered — only body_markdown drives display.
  const renderedHtml = renderMarkdownToSafeHtml(snippet.body_markdown);

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
      <AppHeader />
      <SnippetView snippet={snippet} renderedHtml={renderedHtml} />
    </div>
  );
}
