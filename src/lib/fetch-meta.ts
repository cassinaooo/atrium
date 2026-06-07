import { ssrfSafeFetch, FETCH_TIMEOUT_MS } from "./ssrf-fetch";
import { validatePublicUrl } from "./validate-url";
import { logger } from "./logger";

export interface PageMeta {
  title: string;
  cover_url: string | null;
  // The source site's logo, shown as the card thumbnail. Best-effort: the
  // declared <link rel="icon"> (resolved + https-validated), else the
  // conventional /favicon.ico at the origin. Null only if even that can't be
  // formed (e.g. a non-https origin). The card falls back to an app glyph if
  // the URL turns out to 404 at render time.
  favicon_url: string | null;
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

// Pull the href of the first <link rel="...icon...">. Matches rel-before-href
// and href-before-rel orderings; accepts any rel token containing "icon"
// (icon, shortcut icon, apple-touch-icon). Returns the raw (possibly relative)
// href, or null if no icon link is declared.
function extractIconHref(html: string): string | null {
  const re = new RegExp(
    `<link\\s[^>]*rel=["'][^"']*icon[^"']*["'][^>]*href=["']([^"']+)["']` +
      `|<link\\s[^>]*href=["']([^"']+)["'][^>]*rel=["'][^"']*icon[^"']*["']`,
    "i"
  );
  const m = html.match(re);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

// Resolve the card thumbnail (site logo). Prefers a declared icon link; falls
// back to the conventional /favicon.ico at the origin. Only ever returns an
// https URL that passes the SSRF guard, else null.
function resolveFavicon(html: string, baseUrl: string): string | null {
  const candidates: string[] = [];
  const declared = extractIconHref(html);
  if (declared && /^https?:\/\/|^\/\/|^\//.test(declared)) candidates.push(declared);
  // Universal fallback — almost every site serves /favicon.ico even with no
  // declared <link>.
  candidates.push("/favicon.ico");

  for (const raw of candidates) {
    try {
      const resolved = new URL(raw, baseUrl);
      if (resolved.protocol !== "https:") continue;
      validatePublicUrl(resolved.href);
      return resolved.href;
    } catch {
      // try the next candidate
    }
  }
  return null;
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
      // Accept absolute URLs (https?://) and root-/protocol-relative paths (//)
      // but reject free-form strings like "not a url at all"
      if (!/^https?:\/\/|^\//.test(rawOgImage)) throw new Error("not URL-shaped");
      const resolved = new URL(rawOgImage, baseUrl).href;
      validatePublicUrl(resolved);
      if (new URL(resolved).protocol === "https:") cover_url = resolved;
    } catch {
      cover_url = null;
    }
  }

  return {
    title,
    cover_url,
    favicon_url: resolveFavicon(html, baseUrl),
    excerpt: rawOgDesc ? decodeHTMLEntities(rawOgDesc).slice(0, 200) : "",
  };
}

// Rewrite known PDF-hosting URLs to their HTML equivalents so we can extract
// rich OG metadata instead of parsing a binary PDF.
//   arxiv.org/pdf/{id}[v{n}] → arxiv.org/abs/{id}[v{n}]
//   {biorxiv,medrxiv}.org/…full.pdf → same URL without .full.pdf
export function tryRewritePdfUrl(url: string): string | null {
  const u = new URL(url);

  if (u.hostname === "arxiv.org") {
    const m = u.pathname.match(/^\/pdf\/(.+?)(?:\.pdf)?$/i);
    if (m) return `https://arxiv.org/abs/${m[1]}`;
  }

  if (u.hostname.endsWith("biorxiv.org") || u.hostname.endsWith("medrxiv.org")) {
    if (u.pathname.endsWith(".full.pdf")) {
      return url.replace(/\.full\.pdf$/, "");
    }
  }

  return null;
}

function looksLikePdfUrl(url: string): boolean {
  return new URL(url).pathname.toLowerCase().endsWith(".pdf");
}

const PDF_SIZE_CAP_BYTES = 2 * 1024 * 1024; // 2 MB

async function readBodyCapped(
  body: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array | null> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.length;
      if (total > maxBytes) {
        reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function filenameFromUrl(url: string): string {
  const pathname = new URL(url).pathname;
  return (
    pathname.split("/").pop()?.replace(/\.pdf$/i, "").replace(/[-_]/g, " ") ?? ""
  );
}

async function fetchPdfMeta(url: string, timeoutMs: number): Promise<PageMeta> {
  const host = new URL(url).hostname;
  const filename = filenameFromUrl(url);
  const start = Date.now();

  const res = await ssrfSafeFetch(url, timeoutMs);
  if (!res.ok) return { title: filename || host, cover_url: null, favicon_url: null, excerpt: "" };

  // Bail early when Content-Length reveals an oversized PDF
  const cl = res.headers.get("content-length");
  if (cl && parseInt(cl, 10) > PDF_SIZE_CAP_BYTES) {
    logger.info("extract.pdf_too_large", { host, bytes: cl });
    return { title: filename || host, cover_url: null, favicon_url: null, excerpt: "" };
  }

  const bytes = res.body
    ? await readBodyCapped(res.body as unknown as ReadableStream<Uint8Array>, PDF_SIZE_CAP_BYTES)
    : null;
  if (!bytes) {
    logger.info("extract.pdf_too_large", { host });
    return { title: filename || host, cover_url: null, favicon_url: null, excerpt: "" };
  }

  try {
    const { PDFDocument } = await import("pdf-lib");
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pdfTitle = doc.getTitle()?.trim() || null;
    const pdfAuthor = doc.getAuthor()?.trim() || null;
    const pdfSubject = doc.getSubject()?.trim() || null;

    const title = (pdfTitle || filename || host).slice(0, 500);
    const excerpt = [pdfAuthor, pdfSubject]
      .filter(Boolean)
      .join(": ")
      .slice(0, 200);

    logger.info("extract.pdf_meta_done", {
      host,
      hasTitle: !!pdfTitle,
      hasAuthor: !!pdfAuthor,
      ms: Date.now() - start,
    });
    return { title, cover_url: null, favicon_url: null, excerpt };
  } catch (e) {
    logger.warn("extract.pdf_parse_failed", { host, err: (e as Error).message });
    return { title: host, cover_url: null, favicon_url: null, excerpt: "" };
  }
}

async function fetchHtmlMeta(url: string, timeoutMs: number): Promise<PageMeta> {
  const host = new URL(url).hostname;
  const start = Date.now();

  const res = await ssrfSafeFetch(url, timeoutMs);
  if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);

  const html = await res.text();
  const result = parsePageMeta(html, url);

  logger.info("extract.meta_done", { host, ms: Date.now() - start });
  return result;
}

// Lightweight server-side fetch of og: metadata. No DOM parsing — safe to
// bundle in any serverless function without pulling in jsdom.
// For PDF URLs: rewrites known hosting domains to their HTML siblings first;
// falls back to parsing the PDF metadata dictionary for generic .pdf URLs.
export async function fetchPageMeta(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<PageMeta> {
  validatePublicUrl(url);

  // 1. Rewrite known PDF-hosting domains to their HTML equivalents
  const rewritten = tryRewritePdfUrl(url);
  if (rewritten) {
    logger.info("extract.pdf_rewrite", {
      from: new URL(url).pathname,
      to: new URL(rewritten).pathname,
    });
    return fetchHtmlMeta(rewritten, timeoutMs);
  }

  // 2. URL ends in .pdf — parse the PDF metadata dictionary
  if (looksLikePdfUrl(url)) {
    return fetchPdfMeta(url, timeoutMs);
  }

  // 3. Standard HTML OG extraction
  return fetchHtmlMeta(url, timeoutMs);
}
