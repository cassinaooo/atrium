import { marked } from "marked";
import DOMPurify from "dompurify";
import { DOMPURIFY_CONFIG } from "./markdown-sanitize";

// Browser-side Markdown -> SAFE HTML for the editor's live preview.
//
// Shares the same allow-list as the server renderer (render-markdown.ts) but
// uses the browser's native DOM via the default DOMPurify build — lightweight
// for the client bundle. The authoritative render is still the server one on
// the view page; this is a convenience preview.
marked.setOptions({ gfm: true, breaks: false });

export function renderMarkdownClient(markdown: string): string {
  const dirty = marked.parse(markdown ?? "", { async: false }) as string;
  // Sanitize only in the browser (no window during SSR — preview is a
  // post-hydration, user-triggered action).
  if (typeof window === "undefined") return "";
  return DOMPurify.sanitize(dirty, DOMPURIFY_CONFIG);
}
