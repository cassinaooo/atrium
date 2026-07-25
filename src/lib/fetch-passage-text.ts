// Server-side fetch for save_passages_from_urls: raw text/markdown ONLY,
// returned verbatim. Deliberately NO HTML extraction — reliable article
// extraction is the general-crawler problem (paywalls, bot walls, JS-rendered
// bodies) and agents already carry better extractors; an HTML response gets a
// teaching error that routes them to fetch/extract themselves and use
// save_passages. Fetches ride ssrfSafeFetch (DNS-pinned, redirect-revalidated).

import { ssrfSafeFetch } from "./ssrf-fetch";

// 1 MiB of markdown is ~200k words — far beyond any single passage; bigger
// bodies are almost certainly the wrong file (a binary, a dump) or abuse.
export const MAX_PASSAGE_FETCH_BYTES = 1024 * 1024;

const TEXT_TYPES = ["text/markdown", "text/x-markdown", "text/plain"];

// Caller-fixable fetch problem (bad type, too big, unreachable). The message is
// written for the AGENT to read and act on — it surfaces verbatim per-URL in
// the tool result.
export class PassageFetchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PassageFetchError";
  }
}

export async function fetchPassageText(url: string): Promise<{ text: string }> {
  let res: Response;
  try {
    res = await ssrfSafeFetch(url);
  } catch (e) {
    // SSRF rejection / DNS failure / timeout — re-wrap so callers can treat it
    // as a per-URL tool error rather than an unexpected server failure.
    throw new PassageFetchError((e as Error).message);
  }

  if (!res.ok) {
    throw new PassageFetchError(`Fetch failed with HTTP ${res.status}`);
  }

  const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("text/html")) {
    throw new PassageFetchError(
      "This URL returned an HTML page. Fetch and extract the article text yourself, then save it with save_passages."
    );
  }
  if (!TEXT_TYPES.some((t) => contentType.includes(t))) {
    throw new PassageFetchError(
      `Unsupported content type "${contentType || "unknown"}" — only text/markdown and text/plain are accepted.`
    );
  }

  const text = await res.text();
  if (Buffer.byteLength(text) > MAX_PASSAGE_FETCH_BYTES) {
    throw new PassageFetchError(
      "Content exceeds the 1 MB per-URL limit. Split the document into smaller chunks."
    );
  }
  if (!text.trim()) {
    throw new PassageFetchError("The URL returned an empty body.");
  }

  return { text };
}
