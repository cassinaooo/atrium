import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import { ALLOWED_TAGS, ALLOWED_ATTR } from "./markdown-sanitize";

// Server-side Markdown -> SAFE HTML for the snippet viewer.
//
// Uses sanitize-html (pure JS) rather than DOMPurify+jsdom. jsdom synchronously
// require()s an ESM-only module and throws ERR_REQUIRE_ESM on Vercel's Node
// runtime, which crashed the snippet view page in production (see AGENTS.md
// "Server-side module boundaries"). marked + sanitize-html are jsdom-free and
// run identically on the server and the client.
//
// This is the ONLY path that turns snippet content into renderable HTML. The
// snippet's `raw_html` archive is NEVER fed here — only the canonical
// `body_markdown`. See the snippets migration for the XSS rationale.

marked.setOptions({ gfm: true, breaks: false });

export function renderMarkdownToSafeHtml(markdown: string): string {
  const dirty = marked.parse(markdown ?? "", { async: false }) as string;
  return sanitizeHtml(dirty, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: { "*": ALLOWED_ATTR },
    // Only safe link/image schemes; strips javascript:, data:, etc.
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
  });
}
