import { auth } from "@/auth";
import { redirect, notFound } from "next/navigation";
import { getSnippet } from "@/lib/snippets-db";
import { renderMarkdownToSafeHtml } from "@/lib/render-markdown";
import { audioVersionForSnippet, audioCacheKey } from "@/lib/audio-cache";
import { segmentMarkdown } from "@/lib/markdown-segments";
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
  // rendered — only body_markdown drives display.
  const renderedHtml = renderMarkdownToSafeHtml(snippet.body_markdown);

  // Content hash of what TTS will speak — the Play URL uses it (?v=) so the
  // browser caches the audio immutably and an edit busts it automatically.
  const audioVersion = audioVersionForSnippet(snippet);

  // Per-paragraph segments: each rendered (for highlightable display) with its
  // own audio version (?v= hash of that paragraph's spoken text). The segmenter
  // is shared with the TTS route so seg N's ?v= matches the route's cache key.
  const segments = segmentMarkdown(snippet.body_markdown).map((s) => ({
    html: renderMarkdownToSafeHtml(s.raw),
    audioVersion: audioCacheKey(s.spoken, DEFAULT_VOICE, TTS_MODEL),
  }));

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col overflow-x-hidden">
      <AppHeader back />
      <SnippetView
        snippet={snippet}
        renderedHtml={renderedHtml}
        audioVersion={audioVersion}
        segments={segments}
      />
    </div>
  );
}
