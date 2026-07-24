import { describe, it, expect } from "vitest";
import { mergeCollection, bracketFor, orderOf, type CollectionEntry } from "@/lib/collection";
import type { Item } from "@/lib/db";
import type { Snippet } from "@/lib/snippets-db";

function item(id: string, over: Partial<Item> = {}): Item {
  return {
    id,
    user_id: "u",
    type: "link",
    title: `link ${id}`,
    url: "https://x.test",
    cover_url: null,
    favicon_url: null,
    excerpt: null,
    content_html: null,
    position: 1,
    is_read: false,
    archival_status: "active",
    origin: "user" as const,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    collection_position: null,
    short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
    ...over,
  };
}

function snippet(id: string, over: Partial<Snippet> = {}): Snippet {
  return {
    id,
    user_id: "u",
    title: `snip ${id}`,
    body_markdown: "body",
    speech_text: null,
    refined_markdown: null,
    refined_at: null,
    refine_prompt_version: null,
    raw_html: null,
    source_url: null,
    position: 1,
    archival_status: "active",
    origin: "user" as const,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    collection_position: null,
    short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
    ...over,
  };
}

describe("orderOf", () => {
  it("prefers collection_position when finite", () => {
    expect(orderOf({ collection_position: -5, created_at: "2026-01-01T00:00:00Z" })).toBe(-5);
  });
  it("falls back to -epoch(created_at) when collection_position is null", () => {
    const t = "2026-01-01T00:00:00.000Z";
    expect(orderOf({ collection_position: null, created_at: t })).toBeCloseTo(-Date.parse(t) / 1000);
  });
});

describe("mergeCollection ordering", () => {
  it("interleaves links and snippets by collection_position ascending (smaller = top)", () => {
    const items = [item("a", { collection_position: -30 }), item("b", { collection_position: -10 })];
    const snippets = [snippet("p", { collection_position: -20 }), snippet("q", { collection_position: 5 })];
    const merged = mergeCollection(items, snippets);
    expect(merged.map((e) => e.id)).toEqual(["a", "p", "b", "q"]);
    expect(merged.map((e) => e.kind)).toEqual(["article", "passage", "article", "passage"]);
  });

  it("breaks ties by recency (newer first) then id", () => {
    const items = [
      item("old", { collection_position: -1, created_at: "2026-01-01T00:00:00Z" }),
      item("new", { collection_position: -1, created_at: "2026-06-01T00:00:00Z" }),
    ];
    const merged = mergeCollection(items, []);
    expect(merged.map((e) => e.id)).toEqual(["new", "old"]);
  });

  it("is a stable total order (no entries dropped, both types present)", () => {
    const merged = mergeCollection([item("a"), item("b")], [snippet("p")]);
    expect(merged).toHaveLength(3);
    expect(new Set(merged.map((e) => e.id))).toEqual(new Set(["a", "b", "p"]));
  });
});

describe("bracketFor (cross-type reorder)", () => {
  const ordered: CollectionEntry[] = mergeCollection(
    [item("a", { collection_position: -30 }), item("b", { collection_position: -10 })],
    [snippet("p", { collection_position: -20 }), snippet("q", { collection_position: 5 })]
  ); // [a(-30), p(-20), b(-10), q(5)]

  it("brackets a middle drop between its new neighbours regardless of type", () => {
    // Move q to index 1 (between a and p): final [a, q, p, b]
    const final = [ordered[0], ordered[3], ordered[1], ordered[2]];
    expect(bracketFor(final, "q")).toEqual({ prev: -30, next: -20 });
  });

  it("returns null prev at the top edge", () => {
    const final = [ordered[3], ordered[0], ordered[1], ordered[2]]; // q on top
    expect(bracketFor(final, "q")).toEqual({ prev: null, next: -30 });
  });

  it("returns null next at the bottom edge", () => {
    const final = [ordered[0], ordered[1], ordered[2], ordered[3]]; // q stays bottom
    expect(bracketFor(final, "q")).toEqual({ prev: -10, next: null });
  });

  it("returns the edges for an unknown id", () => {
    expect(bracketFor(ordered, "nope")).toEqual({ prev: null, next: null });
  });
});
