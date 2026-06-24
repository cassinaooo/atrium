import { planReading } from "./plan-reading";
import { renderMarkdownClient } from "./render-markdown-client";
import { readingMarkdown } from "./reading-markdown";
import { markdownToSpeakableText } from "./speakable-text";
import { clipVersion } from "./clip-version";
import type { Snippet } from "./snippets-db";

// The reading view's props (rendered HTML + per-paragraph segments + audio version)
// derived ENTIRELY IN THE BROWSER from a snippet the client already holds — the
// same shape the snippet page used to compute server-side (auth + DB + markdown
// render + planReading), now off the navigation critical path so opening a passage
// is instant. Every dependency is browser-safe: planReading (pure), readingMarkdown
// (pure), markdownToSpeakableText (marked), renderMarkdownClient (marked + browser
// DOMPurify), clipVersion (pure). NONE of audio-cache.ts (node `crypto` + supabase)
// is imported — the `?v=` token is the cache-buster, not the storage key (see
// clip-version.ts), so the client never needs the server's sha256.

// A snippet as the list API delivers it: the base row plus the precomputed
// whole-snippet audio version it attaches (`audioVersionForSnippet`).
export type ReaderSnippet = Snippet & { audioVersion?: string };

export interface ReaderSegmentProps {
  html: string;
  audioVersion: string;
  wordCounts: number[];
  weights: number[];
}

export interface ReaderProps {
  renderedHtml: string;
  audioVersion: string;
  segments: ReaderSegmentProps[];
}

// Mirrors the old `src/app/snippets/[id]/page.tsx` server computation 1:1 (it picked
// the actively-read markdown, rendered it, computed the audio version, then split it
// into per-paragraph segments). The ONE difference is the sanitizer: the server used
// `sanitize-html`, the browser uses DOMPurify (`renderMarkdownClient`) — both produce
// the same safe markup, and SnippetView already renders DOMPurify output (the refine
// preview), so this is a proven path. raw_html is never rendered.
export function readerPropsFromSnippet(snippet: ReaderSnippet): ReaderProps {
  const activeMarkdown = readingMarkdown(snippet);
  // Whole-snippet token: prefer the canonical one the API already attached; fall
  // back to the content hash (only reached for a snippet with no segments at all).
  const wholeSpoken =
    snippet.speech_text && snippet.speech_text.trim()
      ? snippet.speech_text
      : markdownToSpeakableText(activeMarkdown);
  return readerPropsFromMarkdown(activeMarkdown, snippet.audioVersion ?? clipVersion(wholeSpoken));
}

// The same derivation, from raw reading markdown — so a snippet's SAVED text and
// the live REFINE STREAM both build identical per-paragraph reading segments and
// drive the one reader. `audioVersion` (whole-snippet cache-buster) is optional;
// it's only the fallback URL for a snippet with no segments, unused on the stream
// path (which plays per-paragraph). Browser-safe (no node crypto), so the streaming
// view re-derives it every chunk without a server round-trip.
export function readerPropsFromMarkdown(activeMarkdown: string, audioVersion?: string): ReaderProps {
  const renderedHtml = renderMarkdownClient(activeMarkdown);
  const segments: ReaderSegmentProps[] = planReading(activeMarkdown).map((s) => ({
    html: renderMarkdownClient(s.raw),
    audioVersion: clipVersion(s.spoken),
    wordCounts: s.wordCounts,
    weights: s.weights,
  }));
  return { renderedHtml, audioVersion: audioVersion ?? clipVersion(markdownToSpeakableText(activeMarkdown)), segments };
}
