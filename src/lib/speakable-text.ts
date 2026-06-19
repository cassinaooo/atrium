import { marked } from "marked";
import { stripFootnoteRefs } from "./sentence-split";

// Markdown -> plain spoken text for text-to-speech.
//
// This is deliberately dependency-light (marked only) and isomorphic so the
// snippet editor can derive the same spoken text in the browser that the TTS
// route derives on the server — one algorithm, no drift.
//
// NOTE: this produces *text*, never HTML that gets injected into the DOM, so
// the project's "never render untrusted HTML" rule does not apply here — a
// regex tag-strip on our own marked output is fine and keeps the function
// free of jsdom / sanitize-html (which must not reach the client bundle).

const BLOCK_BOUNDARY = /<\/(p|h[1-6]|li|blockquote|tr|div|pre)>/gi;
const LIST_OPEN = /<li[^>]*>/gi;

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&apos;": "'",
  "&nbsp;": " ",
};

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&[a-z]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? m);
}

export function markdownToSpeakableText(markdown: string): string {
  if (!markdown || !markdown.trim()) return "";

  const html = marked.parse(markdown, { async: false }) as string;

  const withBreaks = html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(LIST_OPEN, "\n")
    .replace(BLOCK_BOUNDARY, "\n");

  const stripped = withBreaks.replace(/<[^>]+>/g, "");
  const decoded = decodeEntities(stripped);
  // Drop footnote/citation refs ("[5]") so they're never spoken — the SAME
  // criterion the display uses to drop them as sentences (sentence-split), so audio
  // and display agree. A block/paragraph that is JUST a ref then becomes empty and
  // segmentMarkdown drops it entirely. (Changes the spoken text → busts the audio
  // cache; that's intended.)
  const deFootnoted = stripFootnoteRefs(decoded);

  // Normalise whitespace: trim each line, collapse runs of blank lines, and
  // drop leading/trailing blank lines so TTS doesn't get odd long pauses.
  return deFootnoted
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
