import { describe, it, expect } from "vitest";
import { mergeCollection, bracketFor } from "@/lib/collection";
import { cardAccessibleName } from "@/lib/card-a11y";
import type { Item } from "@/lib/db";
import type { Snippet } from "@/lib/snippets-db";
import type { ListSummary } from "@/lib/lists-db";

// Lists join the merged Collection as a third entry kind, ordered by the same
// collection_position key as articles/passages. These bind the view-layer
// contract: merge order, reorder bracket compatibility, and the card's atomic
// screen-reader name ("List: {title}. {n} items.").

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

function list(id: string, over: Partial<ListSummary> = {}): ListSummary {
  return {
    id,
    user_id: "u",
    title: `list ${id}`,
    position: 1,
    collection_position: null,
    archival_status: "active",
    short_id: null,
    shared_by_user_id: null,
    shared_by_name: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    item_count: 0,
    ...over,
  };
}

describe("mergeCollection with lists", () => {
  it("interleaves lists with articles and passages by collection_position", () => {
    const merged = mergeCollection(
      [item("a", { collection_position: -50 })],
      [snippet("p", { collection_position: -200 })],
      [list("l", { collection_position: -100 })]
    );
    expect(merged.map((e) => `${e.kind}:${e.id}`)).toEqual(["passage:p", "list:l", "article:a"]);
  });

  it("carries the list row and kind on the entry", () => {
    const l = list("l1", { title: "Stoic mornings", item_count: 3, collection_position: -1 });
    const merged = mergeCollection([], [], [l]);
    expect(merged).toHaveLength(1);
    const entry = merged[0];
    expect(entry.kind).toBe("list");
    if (entry.kind === "list") {
      expect(entry.list.title).toBe("Stoic mornings");
      expect(entry.list.item_count).toBe(3);
    }
  });

  it("falls back to -epoch(created_at) ordering for lists without collection_position", () => {
    const merged = mergeCollection(
      [item("a", { collection_position: null, created_at: "2026-01-01T00:00:00.000Z" })],
      [],
      [list("l", { collection_position: null, created_at: "2026-06-01T00:00:00.000Z" })]
    );
    // Newer list sorts above the older article (smaller -epoch).
    expect(merged.map((e) => e.kind)).toEqual(["list", "article"]);
  });

  it("omitting the lists argument keeps the two-type behavior (back-compat)", () => {
    const merged = mergeCollection(
      [item("a", { collection_position: -1 })],
      [snippet("p", { collection_position: -2 })]
    );
    expect(merged.map((e) => e.kind)).toEqual(["passage", "article"]);
  });

  it("bracketFor works across a list neighbour", () => {
    const merged = mergeCollection(
      [item("a", { collection_position: -50 })],
      [snippet("p", { collection_position: -200 })],
      [list("l", { collection_position: -100 })]
    );
    // Dragged article between passage (-200) and list (-100).
    const reordered = [merged[0], merged[2], merged[1]];
    expect(bracketFor(reordered, "a")).toEqual({ prev: -200, next: -100 });
  });
});

describe("cardAccessibleName for lists", () => {
  it("speaks 'List: {title}. {n} items.'", () => {
    const merged = mergeCollection([], [], [list("l", { title: "Stoic mornings", item_count: 3 })]);
    expect(cardAccessibleName(merged[0])).toBe("List: Stoic mornings. 3 items.");
  });

  it("uses the singular for one item", () => {
    const merged = mergeCollection([], [], [list("l", { title: "Solo", item_count: 1 })]);
    expect(cardAccessibleName(merged[0])).toBe("List: Solo. 1 item.");
  });

  it("appends sender attribution on a shared list", () => {
    const merged = mergeCollection(
      [],
      [],
      [list("l", { title: "Gifts", item_count: 2, shared_by_name: "Ana Souza" })]
    );
    expect(cardAccessibleName(merged[0])).toBe("List: Gifts. 2 items. From Ana.");
  });
});
