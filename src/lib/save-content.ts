// Shared "save into Atrium" core — the SINGLE path used by both the HTTP routes
// (src/app/api/items/link, snippets) and the MCP tools (src/app/api/agents/v1). Keeping
// the passage/link write logic here means the connector and the app can never
// drift on validation, SSRF guarding, title fallback, or positioning.

import { createSnippet, type Snippet, type SnippetOrigin } from "@/lib/snippets-db";
import { createItem, getTopPosition, type Item, type ItemOrigin } from "@/lib/db";
import { fetchPageMeta } from "@/lib/fetch-meta";
import { validatePublicUrl } from "@/lib/validate-url";
import { suggestTitleFromBody } from "@/lib/snippet-stats";

// Thrown for caller-fixable input problems (empty text, missing url) so callers
// can map it to a 400 / a tool error distinct from an unexpected failure.
export class SaveContentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SaveContentError";
  }
}

export interface SavePassageInput {
  text: string;
  title?: string | null;
  sourceUrl?: string | null;
}

// Save a markdown passage as a snippet (the production-ready save path).
// `origin` is a SEPARATE argument (never part of the client-parsed input) so a
// caller can't smuggle it in a request body: the MCP tools pass 'agent', the
// HTTP route passes nothing (→ 'user').
export async function savePassage(
  googleId: string,
  input: SavePassageInput,
  origin?: SnippetOrigin
): Promise<Snippet> {
  // Tolerate raw JSON callers (the HTTP route) passing non-strings.
  const body = (typeof input.text === "string" ? input.text : "").trim();
  if (!body) throw new SaveContentError("Passage text is empty");

  const providedTitle =
    typeof input.title === "string" ? input.title.trim() : "";
  const title = (
    providedTitle ||
    suggestTitleFromBody(body) ||
    "Untitled passage"
  ).slice(0, 500);

  const providedSource =
    typeof input.sourceUrl === "string" ? input.sourceUrl.trim() : "";
  const sourceUrl = providedSource ? providedSource.slice(0, 2048) : null;

  return createSnippet(googleId, {
    title,
    body_markdown: body,
    source_url: sourceUrl,
    origin,
  });
}

export interface SaveLinkInput {
  url: string;
  title?: string | null;
}

// Save a URL as a reading-list link. Mirrors POST /api/items/link: SSRF-guarded,
// server-side metadata fetch (5 s cap), favicon fallback.
export async function saveLink(
  googleId: string,
  input: SaveLinkInput,
  // Server-set only, like savePassage's — the MCP tools pass 'agent'.
  origin?: ItemOrigin
): Promise<Item> {
  const url = (typeof input.url === "string" ? input.url : "").trim();
  if (!url) throw new SaveContentError("Missing url");

  // Throws on a malformed or private/SSRF-unsafe address. Re-wrap as a
  // SaveContentError so callers treat it as caller-fixable input (400 / tool
  // error), distinct from an unexpected write failure.
  try {
    validatePublicUrl(url);
  } catch (e) {
    throw new SaveContentError((e as Error).message);
  }

  const hostname = new URL(url).hostname;
  const meta = await fetchPageMeta(url, 5_000).catch(() => null);
  const position = await getTopPosition(googleId);

  return createItem(googleId, {
    type: "link",
    url,
    title: (
      (typeof input.title === "string" ? input.title.trim() : "") ||
      meta?.title ||
      hostname
    ).slice(0, 500),
    cover_url: meta?.cover_url ?? null,
    // Site logo for the card thumbnail; fall back to the conventional path even
    // when metadata fetch failed entirely.
    favicon_url: meta?.favicon_url ?? `https://${hostname}/favicon.ico`,
    excerpt: meta?.excerpt ?? "",
    content_html: null,
    position,
    is_read: false,
    archival_status: "active",
    origin,
  });
}
