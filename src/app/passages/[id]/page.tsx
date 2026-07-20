import { auth } from "@/auth";
import { redirect, notFound } from "next/navigation";
import { getSnippet } from "@/lib/snippets-db";
import { audioVersionForSnippet } from "@/lib/audio-cache";
import ReaderHeader from "@/components/ReaderHeader";
import SnippetReaderClient from "@/components/SnippetReaderClient";

// Deep-link / refresh / share-open fallback for a passage. The in-app home→passage
// tap renders this view INSTANTLY as a client overlay (ReaderProvider) with zero server
// work; this route only runs for a cold URL load. Even here the heavy lifting —
// markdown→HTML + paragraph segmentation (planReading) — happens in the BROWSER
// (SnippetReader → reader-props), so the server does only the cheap, secure bits: auth
// + a single snippet read. raw_html is never rendered. (This deliberately drops SSR of
// the reading HTML: behind auth there's no SEO to lose, and the client render is the
// same path the overlay uses, so both entries are identical.)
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

  // Attach the canonical whole-snippet audio version (the per-paragraph `?v=` tokens
  // are derived client-side — see reader-props / clip-version).
  const withVersion = { ...snippet, audioVersion: audioVersionForSnippet(snippet) };

  return (
    <div className="screen">
      <ReaderHeader />
      <main className="content">
        <SnippetReaderClient snippet={withVersion} />
      </main>
    </div>
  );
}
