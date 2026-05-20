import { Readability } from "@mozilla/readability";
import { JSDOM } from "jsdom";
import createDOMPurify from "dompurify";
import { Agent, fetch as undiciFetch } from "undici";
import { validatePublicUrl, validatePublicUrlWithDns } from "./validate-url";
import { logger } from "./logger";

export interface ExtractedContent {
  title: string;
  content_html: string;
  excerpt: string;
  cover_url: string | null;
}

export interface PageMeta {
  title: string;
  cover_url: string | null;
  excerpt: string;
}

const MAX_REDIRECTS = 5;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT =
  "Mozilla/5.0 (compatible; ReadBot/1.0; +https://github.com/cassinaooo/reader-app)";

// Issues a single-hop fetch that is pinned to the pre-resolved IP of `url`.
// The undici Agent uses a custom `lookup` so the TCP connect target is exactly
// the IP we validated — this closes the DNS-rebinding TOCTOU window where the
// hostname could re-resolve to a private IP between validation and connect.
async function safeSingleFetch(url: URL, signal: AbortSignal) {
  const { address, family } = await validatePublicUrlWithDns(url.toString());
  const agent = new Agent({
    connect: {
      // undici may pass `all: true` in options; Node's net module then expects
      // an array result. Handle both forms so the IP-pinning works correctly.
      lookup: (_hostname, options, cb) => {
        if ((options as { all?: boolean }).all) {
          (cb as unknown as (e: null, addrs: { address: string; family: number }[]) => void)(
            null, [{ address, family }]
          );
        } else {
          cb(null, address, family);
        }
      },
    },
  });
  try {
    return await undiciFetch(url.toString(), {
      headers: { "User-Agent": USER_AGENT },
      signal,
      redirect: "manual",
      dispatcher: agent,
    });
  } finally {
    // Free socket resources promptly; we issue one request per agent.
    agent.close().catch(() => {});
  }
}

// SSRF-safe fetch with manual redirect handling: every hop's URL is
// re-validated (lexically + via DNS), so an attacker-controlled origin cannot
// redirect us to a private/internal address.
async function ssrfSafeFetch(initialUrl: string): Promise<Response> {
  const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  let current = new URL(initialUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const res = await safeSingleFetch(current, signal);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new Error(`Redirect ${res.status} missing Location header`);
      }
      const next = new URL(loc, current);
      logger.info("extract.redirect", {
        from: current.hostname,
        to: next.hostname,
        status: res.status,
      });
      current = next;
      continue;
    }

    // Cast undici Response to the global Response shape callers expect.
    return res as unknown as Response;
  }

  throw new Error("Too many redirects");
}

export async function extractFromUrl(url: string): Promise<ExtractedContent> {
  // SSRF guard — lexical pre-check; ssrfSafeFetch repeats validation per hop
  // with DNS resolution and IP pinning.
  validatePublicUrl(url);

  const host = new URL(url).hostname;
  const start = Date.now();
  logger.info("extract.start", { host });

  const res = await ssrfSafeFetch(url);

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

// Pure: extract og:title/description/image from already-fetched HTML.
// Exported for unit testing without network calls.
export function parsePageMeta(html: string, baseUrl: string): PageMeta {
  const host = new URL(baseUrl).hostname;
  const dom = new JSDOM(html, { url: baseUrl });
  const doc = dom.window.document;

  const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute("content");
  const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute("content");
  const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute("content");
  const pageTitle = doc.querySelector("title")?.textContent ?? null;

  const title = (ogTitle || pageTitle || host).trim().slice(0, 500);

  let cover_url: string | null = null;
  if (ogImage) {
    try {
      validatePublicUrl(ogImage);
      const parsed = new URL(ogImage);
      if (parsed.protocol === "https:") cover_url = ogImage;
    } catch {
      cover_url = null;
    }
  }

  return {
    title,
    cover_url,
    excerpt: (ogDesc ?? "").slice(0, 200),
  };
}

// Lightweight fetch of og:title, og:description, og:image — no Readability parsing.
// Used by the link-save route to reliably populate metadata even when client-side
// extraction fails due to CORS.
export async function fetchPageMeta(url: string): Promise<PageMeta> {
  validatePublicUrl(url);

  const host = new URL(url).hostname;
  const start = Date.now();

  const res = await ssrfSafeFetch(url);
  if (!res.ok) throw new Error(`Failed to fetch: ${res.status}`);

  const html = await res.text();
  const result = parsePageMeta(html, url);

  logger.info("extract.meta_done", { host, ms: Date.now() - start });

  return result;
}
