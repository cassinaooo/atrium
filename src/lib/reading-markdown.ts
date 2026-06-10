// THE central read-path rule for "Refine with LLM" (pure + isomorphic — the
// editor, the view page and the TTS route all share it).
//
// body_markdown is canonical and never touched by refinement; refined_markdown
// is an optional LLM-produced TTS-friendly version of the same content. When a
// refinement exists it drives EVERYTHING the user reads or hears — the rendered
// blocks, the paragraph segments AND the spoken text — so the paragraph
// highlight stays aligned 1:1 with the audio tracks. Reverting is just
// refined_markdown = null; the original is always intact.
//
// Cache/replay: the TTS audio cache is content-addressed on the spoken text,
// which derives from THIS value. Accepting a refinement => new hash => cache
// miss => fresh audio (correct — the content changed). Reverting => the
// original hash => the original audio is still a cache hit.
export function readingMarkdown(snippet: {
  body_markdown: string;
  refined_markdown?: string | null;
}): string {
  return snippet.refined_markdown && snippet.refined_markdown.trim()
    ? snippet.refined_markdown
    : snippet.body_markdown;
}
