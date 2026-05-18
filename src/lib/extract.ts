import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";

export interface ExtractedContent {
  title: string;
  content_html: string;
  excerpt: string;
  cover_url: string | null;
}

export async function extractFromUrl(url: string): Promise<ExtractedContent> {
  const res = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (compatible; ReadBot/1.0; +https://github.com/cassinaooo/reader-app)",
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);

  const html = await res.text();
  const dom = new JSDOM(html, { url });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();

  if (!article) throw new Error("Could not extract readable content");

  const ogImage =
    dom.window.document
      .querySelector('meta[property="og:image"]')
      ?.getAttribute("content") ?? null;

  return {
    title: article.title || new URL(url).hostname,
    content_html: article.content ?? "",
    excerpt: (article.excerpt ?? "").slice(0, 200),
    cover_url: ogImage,
  };
}
