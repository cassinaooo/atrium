import { describe, it, expect } from "vitest";
import {
  normalizeEmail,
  isValidEmail,
  escapeLikePattern,
  buildLinkPayload,
  buildSnippetPayload,
  buildListPayload,
} from "@/lib/share-payload";
import { audioVersionForSnippet } from "@/lib/audio-cache";
import type { Item } from "@/lib/db";
import type { Snippet } from "@/lib/snippets-db";

const ITEM: Item = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: "item-1",
  user_id: "u1",
  type: "link",
  title: "A Link",
  url: "https://example.com/a",
  cover_url: "https://example.com/cover.png",
  favicon_url: "https://example.com/favicon.ico",
  excerpt: "an excerpt",
  content_html: "<p>hi</p>",
  position: 1,
  collection_position: 1,
  is_read: false,
  archival_status: "active",
  origin: "user" as const,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

const SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: "snip-1",
  user_id: "u1",
  title: "A Snippet",
  body_markdown: "Hello **world**",
  speech_text: "Hello world spoken",
  refined_markdown: null,
  refined_at: null,
  refine_prompt_version: null,
  raw_html: "<p>Hello <strong>world</strong></p>",
  source_url: "https://example.com/src",
  position: -1,
  collection_position: -1,
  archival_status: "active",
  origin: "user" as const,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

describe("normalizeEmail", () => {
  it("lowercases and trims", () => {
    expect(normalizeEmail("  Bob@Example.COM ")).toBe("bob@example.com");
  });
});

describe("isValidEmail", () => {
  it("accepts a normal address", () => {
    expect(isValidEmail("bob@example.com")).toBe(true);
    expect(isValidEmail("  Bob@Example.com")).toBe(true);
  });
  it("rejects junk", () => {
    expect(isValidEmail("")).toBe(false);
    expect(isValidEmail("not-an-email")).toBe(false);
    expect(isValidEmail("a@b")).toBe(false);
    expect(isValidEmail("a b@example.com")).toBe(false);
  });
});

describe("escapeLikePattern", () => {
  it("escapes LIKE wildcards so they match literally", () => {
    expect(escapeLikePattern("john_doe@x.com")).toBe("john\\_doe@x.com");
    expect(escapeLikePattern("a%b@x.com")).toBe("a\\%b@x.com");
    expect(escapeLikePattern("plain@x.com")).toBe("plain@x.com");
    expect(escapeLikePattern("a\\b@x.com")).toBe("a\\\\b@x.com");
  });
});

describe("buildLinkPayload", () => {
  it("snapshots only the display fields, no ids or status", () => {
    const p = buildLinkPayload(ITEM);
    expect(p).toEqual({
      title: "A Link",
      url: "https://example.com/a",
      cover_url: "https://example.com/cover.png",
      excerpt: "an excerpt",
      content_html: "<p>hi</p>",
    });
    // never leak ownership / lifecycle into the copy
    expect(p).not.toHaveProperty("id");
    expect(p).not.toHaveProperty("user_id");
    expect(p).not.toHaveProperty("archival_status");
  });
});

describe("buildSnippetPayload", () => {
  it("copies body_markdown and speech_text verbatim (so the TTS cache hits)", () => {
    const p = buildSnippetPayload(SNIPPET);
    expect(p).toEqual({
      title: "A Snippet",
      body_markdown: "Hello **world**",
      speech_text: "Hello world spoken",
      refined_markdown: null,
      refine_prompt_version: null,
      raw_html: "<p>Hello <strong>world</strong></p>",
      source_url: "https://example.com/src",
    });
    expect(p).not.toHaveProperty("id");
    expect(p).not.toHaveProperty("user_id");
  });

  it("copies an active refinement verbatim — the recipient hears the SENDER's refined audio", () => {
    // The sender's TTS cache is keyed on the REFINED text; copying it verbatim
    // means the recipient's in-tab playback (and their accepted copy) hit the
    // sender's already-generated audio AND get the TTS-prepped version.
    const p = buildSnippetPayload({
      ...SNIPPET,
      refined_markdown: "Title: A Snippet\n\nHello world",
      refine_prompt_version: "v3",
    });
    expect(p.refined_markdown).toBe("Title: A Snippet\n\nHello world");
    expect(p.refine_prompt_version).toBe("v3");
  });

  it("yields the same TTS audio version as the original (cache hits, not regen)", () => {
    // A snippet copied to a recipient must produce the identical content-
    // addressed audio key, so playback hits the sender's cached audio.
    const original = audioVersionForSnippet(SNIPPET);
    const copy = audioVersionForSnippet(buildSnippetPayload(SNIPPET));
    expect(copy).toBe(original);
    expect(copy).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("buildListPayload", () => {
  const LIST = {
    id: "list-1",
    user_id: "u1",
    title: "Stoic mornings",
    position: 1,
    collection_position: -100,
    archival_status: "active" as const,
    short_id: null,
    shared_by_user_id: null,
    shared_by_name: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };

  it("snapshots title + children in display order (collection_position asc)", () => {
    const p = buildListPayload(
      LIST,
      [{ ...ITEM, collection_position: -5 }],
      [{ ...SNIPPET, collection_position: -10 }]
    );
    expect(p.title).toBe("Stoic mornings");
    expect(p.children.map((c) => c.kind)).toEqual(["snippet", "link"]);
    expect(p.children[0].payload.title).toBe("A Snippet");
    expect(p.children[1].payload.title).toBe("A Link");
  });

  it("child payloads match the single-item builders exactly", () => {
    const p = buildListPayload(LIST, [ITEM], [SNIPPET]);
    const link = p.children.find((c) => c.kind === "link");
    const snip = p.children.find((c) => c.kind === "snippet");
    expect(link?.payload).toEqual(buildLinkPayload(ITEM));
    expect(snip?.payload).toEqual(buildSnippetPayload(SNIPPET));
  });

  it("an empty list snapshots no children", () => {
    expect(buildListPayload(LIST, [], []).children).toEqual([]);
  });
});
