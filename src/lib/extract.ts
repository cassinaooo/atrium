import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import createDOMPurify from "dompurify";
import { validatePublicUrl } from "./validate-url";
import { logger } from "./logger";

export interface ExtractedContent {
  title: string;
  content_html: string;
  excerpt: string;
  cover_url: string | null;
}

export async function extractFromUrl(url: string): Promise<ExtractedContent> {
  // SSRF guard — must happen before any network request
  validatePublicUrl(url);

  const host = new URL(url).hostname;
  const start = Date.now();
  logger.info("extract.start", { host });

  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (compatible; ReadBot/1.0; +https://github.com/cassinaooo/reader-app)",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    logger.error("extract.fetch_failed", { host, status: res.status, ms: Date.now() - start });
    throw new Error(`Failed to fetch: ${res.status}`);
  }

  const html = await res.text();
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();

  if (!article) {
    logger.warn("extract.parse_failed", { host, ms: Date.now() - start });
    throw new Error("Could not extract readable content");
  }

  // Sanitize extracted HTML server-side using DOMPurify + jsdom window
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const DOMPurify = createDOMPurify(new JSDOM("").window as any);
  const cleanHtml = DOMPurify.sanitize(article.content ?? "", {
    ALLOWED_TAGS: [
      "p", "br", "b", "i", "em", "strong", "a", "ul", "ol", "li",
      "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "code",
      "img", "figure", "figcaption", "table", "thead", "tbody", "tr",
      "th", "td", "div", "span", "hr",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "title", "target", "rel"],
    ALLOW_DATA_ATTR: false,
    FORCE_BODY: true,
  });

  // Only store og:image if it's a valid public HTTPS URL
  const rawOgImage =
    dom.window.document
      .querySelector('meta[property="og:image"]')
      ?.getAttribute("content") ?? null;

  let cover_url: string | null = null;
  if (rawOgImage) {
    try {
      validatePublicUrl(rawOgImage);
      const parsed = new URL(rawOgImage);
      if (parsed.protocol === "https:") cover_url = rawOgImage;
    } catch {
      cover_url = null;
    }
  }

  logger.info("extract.done", { host, ms: Date.now() - start });

  return {
    title: article.title || new URL(url).hostname,
    content_html: cleanHtml,
    excerpt: (article.excerpt ?? "").slice(0, 200),
    cover_url,
  };
}
