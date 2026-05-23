import { ssrfSafeFetch, FETCH_TIMEOUT_MS } from "./ssrf-fetch";
import { validatePublicUrl } from "./validate-url";
import { logger } from "./logger";

export interface PageMeta {
  title: string;
  cover_url: string | null;
  excerpt: string;
}

// Regex-based extraction of a <meta> tag content value. Handles both attribute
// orderings (property-first and content-first) and single/double quotes.
function extractMetaContent(html: string, property: string): string | null {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(
    `<meta\\s[^>]*(?:property|name)=["']${escaped}["'][^>]*content=["']([^"']+)["']` +
    `|<meta\\s[^>]*content=["']([^"']+)["'][^>]*(?:property|name)=["']${escaped}["']`,
    "i"
  );
  const m = html.match(re);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function decodeHTMLEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#x27;/g, "'");
}

// Pure: extract og:title/description/image from already-fetched HTML.
// Uses regex — no DOM dependency — so it is safe to import in any runtime.
export function parsePageMeta(html: string, baseUrl: string): PageMeta {
  const host = new URL(baseUrl).hostname;

  const rawOgTitle = extractMetaContent(html, "og:title");
  const rawPageTitle = html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] ?? null;
  const rawOgDesc = extractMetaContent(html, "og:description");
  const rawOgImage = extractMetaContent(html, "og:image");

  const ogTitle = rawOgTitle ? decodeHTMLEntities(rawOgTitle.trim()) : null;
  const pageTitle = rawPageTitle ? decodeHTMLEntities(rawPageTitle.trim()) : null;
  const title = (ogTitle || pageTitle || host).slice(0, 500);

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

  return {
    title,
    cover_url,
    excerpt: rawOgDesc ? decodeHTMLEntities(rawOgDesc).slice(0, 200) : "",
  };
}

// Lightweight server-side fetch of og: metadata. No DOM parsing — safe to
// bundle in any serverless function without pulling in jsdom.
export async function fetchPageMeta(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<PageMeta> {
  validatePublicUrl(url);

  const host = new URL(url).hostname;
  const start = Date.now();

  const res = await ssrfSafeFetch(url, timeoutMs);
  if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);

  const html = await res.text();
  const result = parsePageMeta(html, url);

  logger.info("extract.meta_done", { host, ms: Date.now() - start });

  return result;
}
