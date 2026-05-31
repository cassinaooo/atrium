import { marked } from "marked";
import { markdownToSpeakableText } from "./speakable-text";

// Split a snippet's markdown into top-level blocks for paragraph-by-paragraph
// playback + highlighting. Uses marked's lexer (NOT a naive \n\n split) so a
// list or blockquote stays ONE block. Each segment carries its source markdown
// (`raw`, for rendering) and its plain `spoken` text (for TTS). Segments with no
// spoken text (horizontal rules, blank space) are dropped, so the rendered
// blocks, the audio tracks, and the cache keys all align 1:1 by index.
//
// Isomorphic (marked + regex, no server-only deps): the view page renders each
// segment, the TTS route synthesizes segment N, and both agree because they call
// this same function.

export interface MarkdownSegment {
  raw: string;
  spoken: string;
}

export function segmentMarkdown(body: string): MarkdownSegment[] {
  if (!body || !body.trim()) return [];
  const segments: MarkdownSegment[] = [];
  for (const token of marked.lexer(body)) {
    const raw = token.raw;
    if (!raw || !raw.trim()) continue; // skip "space" tokens
    const spoken = markdownToSpeakableText(raw);
    if (!spoken.trim()) continue; // skip hr / non-spoken blocks
    segments.push({ raw, spoken });
  }
  return segments;
}
