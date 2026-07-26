import { describe, it, expect } from "vitest";
import { cardAccessibleName } from "@/lib/card-a11y";
import type { CollectionEntry } from "@/lib/collection";
import type { Item } from "@/lib/db";
import type { Snippet } from "@/lib/snippets-db";

// The card's accessible NAME is the single string a screen reader speaks for the
// whole card (the card is one atomic focus stop). It replaces TalkBack descending
// into the styled children and reading "paragraph mark / 21 pixels color brown /
// Listen / More actions" as separate stops. Desired spoken form (from the a11y
// UX video): "Passage: {title}. {N} minute listen." / "Article: {title}. {host}."
// TalkBack itself appends "link, double tap to activate" from the role — so the
// name must NOT bake in "double tap".

function passage(over: Partial<Snippet> = {}): CollectionEntry {
  const snippet = {
    id: "s1",
    user_id: "u1",
    title: "The Gift We Give To Tomorrow",
    // ~200 words → 1 min; repeat to reach a stable multi-minute estimate.
    body_markdown: Array(2400).fill("word").join(" "),
    speech_text: null,
    refined_markdown: null,
    refined_at: null,
    refine_prompt_version: null,
    raw_html: null,
    source_url: null,
    position: 1,
    collection_position: 1,
    archival_status: "active",
    created_at: "2026-01-01T00:00:00.000Z",
    ...over,
  } as Snippet;
  return { kind: "passage", id: snippet.id, order: 1, snippet };
}

function article(over: Partial<Item> = {}): CollectionEntry {
  const item = {
    id: "a1",
    user_id: "u1",
    type: "link",
    title: "An Interesting Read",
    url: "https://www.example.com/some/article",
    cover_url: null,
    favicon_url: null,
    excerpt: null,
    content_html: null,
    position: 1,
    collection_position: 2,
    is_read: false,
    archival_status: "active",
    created_at: "2026-01-01T00:00:00.000Z",
    ...over,
  } as Item;
  return { kind: "article", id: item.id, order: 2, item };
}

describe("cardAccessibleName", () => {
  it("names a passage as its type, title, and listen time", () => {
    const name = cardAccessibleName(passage());
    expect(name).toBe("Passage: The Gift We Give To Tomorrow. 12 minute listen.");
  });

  it("does not bake in 'double tap' (TalkBack appends that from the role)", () => {
    expect(cardAccessibleName(passage()).toLowerCase()).not.toContain("double tap");
    expect(cardAccessibleName(article()).toLowerCase()).not.toContain("double tap");
  });

  it("uses a 1-minute floor for a very short passage", () => {
    const name = cardAccessibleName(passage({ body_markdown: "Just a few words." }));
    expect(name).toBe("Passage: The Gift We Give To Tomorrow. 1 minute listen.");
  });

  it("appends listen PROGRESS when a resume mark is passed", () => {
    // The 2400-word passage is a 12-minute listen; a mid mark reads "x of 12".
    const name = cardAccessibleName(passage(), { seg: 300, sentence: 0 });
    expect(name).toMatch(/^Passage: The Gift We Give To Tomorrow\. \d+ of 12 minute listen\.$/);
  });

  it("stays total-only for the very start (0,0) and for no mark", () => {
    const total = "Passage: The Gift We Give To Tomorrow. 12 minute listen.";
    expect(cardAccessibleName(passage(), null)).toBe(total);
    expect(cardAccessibleName(passage(), { seg: 0, sentence: 0 })).toBe(total);
  });

  it("names an article as its type, title, and host (www stripped)", () => {
    expect(cardAccessibleName(article())).toBe(
      "Article: An Interesting Read. example.com."
    );
  });

  it("falls back to a placeholder title, and omits host when the URL is unusable", () => {
    expect(cardAccessibleName(passage({ title: "" }))).toContain("Passage: Untitled passage.");
    expect(cardAccessibleName(article({ title: "", url: null }))).toBe(
      "Article: Untitled article."
    );
  });
});
