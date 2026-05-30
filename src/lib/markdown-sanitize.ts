// Single source of truth for which tags/attributes survive sanitization of
// rendered snippet markdown. Pure data, no DOM/parser imports — safe in any
// runtime. The server renderer (sanitize-html) and the client preview
// (DOMPurify) each adapt these lists to their own config shape so the two can't
// drift on *what* is allowed.
export const ALLOWED_TAGS = [
  "p", "br", "b", "i", "em", "strong", "a", "ul", "ol", "li",
  "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
  "img", "figure", "figcaption", "table", "thead", "tbody", "tr",
  "th", "td", "div", "span", "hr", "del",
];

export const ALLOWED_ATTR = ["href", "src", "alt", "title", "target", "rel"];

// DOMPurify-shaped config (browser, client preview).
export const DOMPURIFY_CONFIG = {
  ALLOWED_TAGS,
  ALLOWED_ATTR,
  ALLOW_DATA_ATTR: false,
};
