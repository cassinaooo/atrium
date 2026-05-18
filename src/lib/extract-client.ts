import { Readability } from "@mozilla/readability";
import DOMPurify from "dompurify";

export interface ExtractedContent {
  title: string;
  content_html: string;
  excerpt: string;
  cover_url: string | null;
}

const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    "p", "br", "b", "i", "em", "strong", "a", "ul", "ol", "li",
    "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
    "img", "figure", "figcaption", "table", "thead", "tbody", "tr",
    "th", "td", "div", "span", "hr",
  ],
  ALLOWED_ATTR: ["href", "src", "alt", "title", "target", "rel"],
  ALLOW_DATA_ATTR: false,
  FORCE_BODY: true,
};

export async function extractFromUrlClient(url: string): Promise<ExtractedContent> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);

  const html = await res.text();
  const doc = new DOMParser().parseFromString(html, "text/html");

  // Ensure relative URLs resolve correctly before Readability processes them
  const base = doc.createElement("base");
  base.href = url;
  doc.head.prepend(base);

  const article = new Readability(doc).parse();
  if (!article) throw new Error("Could not parse content");

  const ogImage =
    doc.querySelector('meta[property="og:image"]')?.getAttribute("content") ?? null;
  let cover_url: string | null = null;
  if (ogImage) {
    try {
      const parsed = new URL(ogImage);
      if (parsed.protocol === "https:") cover_url = ogImage;
    } catch {
      cover_url = null;
    }
  }

  return {
    title: article.title || new URL(url).hostname,
    content_html: DOMPurify.sanitize(article.content ?? "", PURIFY_CONFIG) as string,
    excerpt: (article.excerpt ?? "").slice(0, 200),
    cover_url,
  };
}
