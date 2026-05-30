// DOMPurify allow-list shared by the server-side snippet renderer
// (render-markdown.ts) and the client-side live preview
// (render-markdown-client.ts) so the two never drift. Pure data — no DOM
// imports — safe to import from either runtime.
export const MARKDOWN_SANITIZE_CONFIG = {
  ALLOWED_TAGS: [
    "p", "br", "b", "i", "em", "strong", "a", "ul", "ol", "li",
    "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
    "img", "figure", "figcaption", "table", "thead", "tbody", "tr",
    "th", "td", "div", "span", "hr", "del",
  ],
  ALLOWED_ATTR: ["href", "src", "alt", "title", "target", "rel"],
  ALLOW_DATA_ATTR: false,
};
