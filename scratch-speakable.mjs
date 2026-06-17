// Replicates src/lib/speakable-text.ts markdownToSpeakableText EXACTLY (marked +
// regex tag-strip), then post-processes for the alignment benchmark:
//   - drop chrome-distiller footnote citation markers "[NN]" (not narration)
//   - collapse the whole section into ONE paragraph (the stress-case clip)
import { marked } from "marked";
import fs from "fs";

const BLOCK_BOUNDARY = /<\/(p|h[1-6]|li|blockquote|tr|div|pre)>/gi;
const LIST_OPEN = /<li[^>]*>/gi;
const ENTITIES = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };
function decodeEntities(s) {
  return s
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&[a-z]+;/gi, (m) => ENTITIES[m.toLowerCase()] ?? m);
}
function markdownToSpeakableText(markdown) {
  if (!markdown || !markdown.trim()) return "";
  const html = marked.parse(markdown, { async: false });
  const withBreaks = html.replace(/<br\s*\/?>/gi, "\n").replace(LIST_OPEN, "\n").replace(BLOCK_BOUNDARY, "\n");
  const stripped = withBreaks.replace(/<[^>]+>/g, "");
  const decoded = decodeEntities(stripped);
  return decoded.split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

const md = fs.readFileSync("/home/claude/fa-bench/section.md", "utf8");
let spoken = markdownToSpeakableText(md);
fs.writeFileSync("/home/claude/fa-bench/spoken_prod_verbatim.txt", spoken); // with footnote markers, multi-paragraph

// Drop citation markers like [27] (and the stray standalone heading bullet); collapse to one paragraph.
let oneP = spoken
  .replace(/\[\d+\]/g, " ")          // footnote citation numbers
  .replace(/\*+/g, " ")              // stray emphasis markers leaked by malformed source md
  .replace(/\s+/g, " ")               // all whitespace -> single space (ONE paragraph)
  .replace(/\s+([.,;:])/g, "$1")     // tidy space-before-punct introduced by removals
  .trim();
fs.writeFileSync("/home/claude/fa-bench/spoken.txt", oneP);
console.log("verbatim chars:", spoken.length, "| one-paragraph chars:", oneP.length);
console.log("--- head ---\n" + oneP.slice(0, 300));
console.log("--- tail ---\n" + oneP.slice(-200));
