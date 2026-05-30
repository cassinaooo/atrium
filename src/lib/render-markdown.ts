import { marked } from "marked";
import createDOMPurify from "dompurify";
import { JSDOM } from "jsdom";

// Server-side Markdown -> SAFE HTML for the snippet viewer.
//
// This is the ONLY path that turns snippet content into renderable HTML, and
// it always runs through DOMPurify. The snippet's `raw_html` archive is never
// fed here — only the canonical `body_markdown`. See the snippets migration
// for the XSS rationale.
//
// NOTE: this module imports jsdom and must NEVER be imported by
// `src/app/api/items/link/route.ts` or its dependency graph (see AGENTS.md
// "Server-side module boundaries"). It is used only by snippet view pages.

marked.setOptions({ gfm: true, breaks: false });

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const purify = createDOMPurify(new JSDOM("").window as any);

export function renderMarkdownToSafeHtml(markdown: string): string {
  const dirty = marked.parse(markdown ?? "", { async: false }) as string;
  return purify.sanitize(dirty, {
    ALLOWED_TAGS: [
      "p", "br", "b", "i", "em", "strong", "a", "ul", "ol", "li",
      "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
      "img", "figure", "figcaption", "table", "thead", "tbody", "tr",
      "th", "td", "div", "span", "hr", "del",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "title", "target", "rel"],
    ALLOW_DATA_ATTR: false,
  });
}
