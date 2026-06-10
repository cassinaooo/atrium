import TurndownService from "turndown";

// HTML -> Markdown conversion for pasted / shared rich content.
//
// turndown (v7) bundles a pure-JS DOM (domino), so this runs identically in
// the browser (paste handler) and in Node (tests / server) WITHOUT pulling in
// jsdom — keeping it well clear of the `link` route's jsdom prohibition
// (see AGENTS.md "Server-side module boundaries").
const service = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
  emDelimiter: "*",
});

// Inline wrappers a block's first text may be nested in (e.g. a self-linked
// heading wraps its text in <a>). The drop-cap letter must be hoisted PAST
// these so it merges into the actual text run, not before the wrapper.
const INLINE_WRAPPERS = "(?:<(?:a|span|em|strong|b|i|mark|small)\\b[^>]*>)*";

// FM1 — rejoin a detached drop-cap initial letter.
//
// Some paste sources (notably gwern.net) render a section's drop-cap first
// letter as a BARE TEXT NODE positioned immediately BEFORE the block it
// decorates, rather than as the block's first character:
//   <section ...>C<h1 class="heading"><a ...>hatbot Fixes</a></h1>   (heading)
//   ...</h1>W<p class="first-graf block">hat is to be done?</p>      (paragraph)
// Turndown faithfully serialises that split DOM into an orphan "C"/"W" markdown
// block + a first-letter-stripped block ("[hatbot Fixes]", a lone "W"), so TTS
// reads single letters aloud and section titles lose their initial.
//
// We move the lone letter to the front of the following block's first text run
// (inside any inline wrapper). This is a STRUCTURAL repair only — the letter and
// every other character are preserved (verified: identical letter count before
// and after), just re-attached to the word they belong to. CSS-only drop caps
// (where the full word stays in the element) don't match and are left alone.
//
// SCOPE: this fixes the clean single-letter case — the dominant pattern. It does
// NOT recover drop caps where MORE than the initial letter was detached/lost in
// the source DOM (e.g. gwern's "<section>e<h4><a>ative Writing…" where "Cr" is
// simply gone), nor does it strip unrelated paste chrome ("Tap to expand"
// collapse buttons). Those residuals are left for the downstream "Refine with
// LLM" step.
const DETACHED_DROPCAP = new RegExp(
  `>([A-Za-z])(<(?:h[1-6]|p|li)\\b[^>]*>${INLINE_WRAPPERS})`,
  "g"
);

export function normalizeDetachedDropcaps(html: string): string {
  return html.replace(DETACHED_DROPCAP, ">$2$1");
}

// FM2 — leaked CSS. Some paste sources (gwern's clipboard processor) serialize
// an injected <style> element's CSS as TEXT, so raw rules land in the markdown
// and TTS reads them aloud ("#banner { border: 6px solid … }"). Two layers:
// strip literal <style> elements pre-turndown, and drop any output block that
// is PURE CSS rules (selector { decl: value; … } sequences — nothing else).
// Prose that merely mentions braces or selectors doesn't match.
const STYLE_ELEMENT = /<style\b[^>]*>[\s\S]*?<\/style>/gi;
const CSS_RULE_BLOCK = /^\s*(?:[^{}\n]{1,200}\{[^{}]*[\w-]+\s*:[^{}]*\}\s*)+$/;

function dropCssRuleBlocks(markdown: string): string {
  return markdown
    .split(/\n{2,}/)
    .filter((block) => !CSS_RULE_BLOCK.test(block))
    .join("\n\n");
}

export function htmlToMarkdown(html: string): string {
  if (!html || !html.trim()) return "";
  const cleaned = normalizeDetachedDropcaps(html.replace(STYLE_ELEMENT, ""));
  return dropCssRuleBlocks(service.turndown(cleaned)).trim();
}
