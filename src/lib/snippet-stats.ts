// Lightweight, dependency-free derivations over a snippet's markdown body.
// Used for the card summary (preview, word count, listen estimate) and for
// auto-suggesting a title from the first line.

const TITLE_MAX = 120;

// Strip the most common inline markdown markers so derived text reads as
// plain prose. Intentionally shallow — this is for previews/counts, not a
// full markdown parser.
function stripInlineMarkdown(s: string): string {
  return s
    .replace(/`{1,3}([^`]*)`{1,3}/g, "$1") // inline code
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // links / images -> label
    .replace(/[*_]{1,3}([^*_]+)[*_]{1,3}/g, "$1") // bold / italic
    .replace(/[*_~]/g, "") // stray emphasis chars
    .replace(/^#{1,6}\s+/gm, "") // heading markers
    .replace(/^>\s?/gm, "") // blockquote markers
    .replace(/^[-*+]\s+/gm, "") // list bullets
    .replace(/^\d+\.\s+/gm, ""); // ordered list markers
}

export function suggestTitleFromBody(body: string): string {
  const firstLine = body
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return "";
  const cleaned = stripInlineMarkdown(firstLine).trim();
  return cleaned.length > TITLE_MAX ? cleaned.slice(0, TITLE_MAX).trimEnd() : cleaned;
}

export function countWords(body: string): number {
  const text = stripInlineMarkdown(body).trim();
  if (!text) return 0;
  return text.split(/\s+/).filter(Boolean).length;
}

export function listenMinutes(wordCount: number, wpm = 200): number {
  if (wordCount <= 0) return 0;
  return Math.max(1, Math.round(wordCount / wpm));
}

export function bodyPreview(body: string, max = 140): string {
  const text = stripInlineMarkdown(body).replace(/\s+/g, " ").trim();
  if (text.length <= max) return text;
  return text.slice(0, max).trimEnd() + "…";
}
