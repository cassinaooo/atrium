// Pure, jsdom-free helpers for user-to-user sharing. Snapshots an owned item
// or snippet into the immutable copy stored on a `shares` row, plus email
// normalization/validation. No DB or DOM access — safe to unit test and to
// import from anywhere.

import type { Item } from "./db";
import type { Snippet } from "./snippets-db";
import type { List } from "./lists-db";
import { orderOf } from "./collection";

export type ShareItemType = "link" | "snippet" | "list";
// 'link' = a Copy-link TEMPLATE row: addressed to nobody, claimable by any
// signed-in opener of its /i/<short> (each claim is a child 'received' row).
export type ShareStatus = "pending" | "received" | "accepted" | "rejected" | "link";

// Snapshot copied onto a share at share time (no live reference to the
// original row). Shape mirrors what materializing a recipient copy needs.
export interface LinkPayload {
  title: string;
  url: string | null;
  cover_url: string | null;
  excerpt: string | null;
  content_html: string | null;
}

export interface SnippetPayload {
  title: string;
  body_markdown: string;
  // Copied verbatim so the content-addressed TTS cache (sha256 of
  // model+voice+spoken-text) hits the sender's already-generated audio.
  speech_text: string | null;
  // The sender's LLM refinement rides along: the spoken text — and therefore
  // the cache key — derives from the refined text when present (see
  // reading-markdown.ts), so the recipient hears the sender's TTS-prepped
  // audio as a cache hit instead of the raw paste. They can revert/re-refine
  // their own copy after accepting.
  refined_markdown: string | null;
  refine_prompt_version: string | null;
  raw_html: string | null;
  source_url: string | null;
}

// A whole list: its name + every child's snapshot, in display order. Sharing a
// list cascades to the children by design — the recipient receives ONE list
// (one Inbox card) that materializes with all its items inside.
export type ListChildSnapshot =
  | { kind: "link"; payload: LinkPayload }
  | { kind: "snippet"; payload: SnippetPayload };

export interface ListPayload {
  title: string;
  children: ListChildSnapshot[];
}

export type SharePayload = LinkPayload | SnippetPayload | ListPayload;

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

// Deliberately permissive single-@ check — we only need to weed out obvious
// junk; deliverability isn't our concern (a typo'd address simply never gets
// claimed). Requires a dotted domain and no internal whitespace.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_RE.test(normalizeEmail(email));
}

// Escape LIKE/ILIKE metacharacters so a value is matched LITERALLY. Without
// this, an email containing `_` or `%` (e.g. "john_doe@x.com") would act as a
// wildcard in a PostgREST `ilike` filter and could match a DIFFERENT account.
// Backslash is the default LIKE escape char in Postgres.
export function escapeLikePattern(value: string): string {
  return value.replace(/([\\%_])/g, "\\$1");
}

export function buildLinkPayload(item: Item): LinkPayload {
  return {
    title: item.title,
    url: item.url,
    cover_url: item.cover_url,
    excerpt: item.excerpt,
    content_html: item.content_html,
  };
}

// Snapshot a list + its children in display order (the same collection_position
// ordering the list screen renders — see lists-db/collection.ts).
export function buildListPayload(list: List, items: Item[], snippets: Snippet[]): ListPayload {
  const children = [
    ...items.map((i) => ({ kind: "link" as const, order: orderOf(i), payload: buildLinkPayload(i) })),
    ...snippets.map((s) => ({ kind: "snippet" as const, order: orderOf(s), payload: buildSnippetPayload(s) })),
  ]
    .sort((a, b) => a.order - b.order)
    .map(({ kind, payload }) => ({ kind, payload }) as ListChildSnapshot);
  return { title: list.title, children };
}

export function buildSnippetPayload(snippet: Snippet): SnippetPayload {
  return {
    title: snippet.title,
    body_markdown: snippet.body_markdown,
    speech_text: snippet.speech_text,
    refined_markdown: snippet.refined_markdown,
    refine_prompt_version: snippet.refine_prompt_version,
    raw_html: snippet.raw_html,
    source_url: snippet.source_url,
  };
}
