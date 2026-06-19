import { auth } from "@/auth";
import { redirect, notFound } from "next/navigation";
import { getSnippet } from "@/lib/snippets-db";
import { renderMarkdownToSafeHtml } from "@/lib/render-markdown";
import { readingMarkdown } from "@/lib/reading-markdown";
import { audioVersionForSnippet, audioCacheKey } from "@/lib/audio-cache";
import { segmentMarkdown } from "@/lib/markdown-segments";
import { planSegment } from "@/lib/sentence-segmentation";
import { DEFAULT_VOICE, TTS_MODEL } from "@/lib/tts-config";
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
  // rendered. Display derives from the ACTIVELY-READ markdown — the LLM
  // refinement when one exists, else the canonical body — so what the user
  // sees, the paragraph highlight and the audio all come from one text (see
  // reading-markdown.ts). Revert (refined_markdown = null) restores the
  // original everywhere.
  const activeMarkdown = readingMarkdown(snippet);
  const renderedHtml = renderMarkdownToSafeHtml(activeMarkdown);

  // Content hash of what TTS will speak — the Play URL uses it (?v=) so the
  // browser caches the audio immutably; an edit OR a refinement busts it
  // automatically (and reverting restores the original, still-cached hash).
  const audioVersion = audioVersionForSnippet(snippet);

  // Per-paragraph segments: each rendered (for highlightable display) with its
  // own audio version (?v= hash of that paragraph's spoken text). The segmenter
  // is shared with the TTS route so seg N's ?v= matches the route's cache key.
  // Each segment also carries its sentence PLAN (computed once here, server-side):
  // the per-sentence word counts the client uses to place <span data-sentence=k>
  // and the per-sentence weights for the estimate — the SAME segmentation the
  // aligner folds by, so spans and aligned timestamps line up 1:1 (sentence-
  // segmentation.ts). The client never re-segments.
  const segments = segmentMarkdown(activeMarkdown).map((s) => {
    const plan = planSegment(s.spoken);
    return {
      html: renderMarkdownToSafeHtml(s.raw),
      audioVersion: audioCacheKey(s.spoken, DEFAULT_VOICE, TTS_MODEL),
      wordCounts: plan.wordCounts,
      weights: plan.weights,
    };
  });

  return (
    <div className="screen">
      <AppHeader back section="Passage" />
      <main className="content">
        <SnippetView
          snippet={snippet}
          renderedHtml={renderedHtml}
          audioVersion={audioVersion}
          segments={segments}
        />
      </main>
    </div>
  );
}
