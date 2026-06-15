// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { wrapSentencesInElement, wrapSentencesHtml } from "@/lib/wrap-sentences";

function build(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

describe("wrapSentencesInElement", () => {
  it("wraps each sentence of a paragraph in a data-sentence span", () => {
    const el = build("<p>One sentence. Two sentence. Three.</p>");
    const weights = wrapSentencesInElement(el);
    const spans = el.querySelectorAll("[data-sentence]");
    expect(weights).toHaveLength(3);
    // Distinct global indices 0,1,2.
    expect([...new Set([...spans].map((s) => s.getAttribute("data-sentence")))]).toEqual([
      "0",
      "1",
      "2",
    ]);
    // No text is lost.
    expect(el.textContent).toBe("One sentence. Two sentence. Three.");
  });

  it("preserves inline markup inside a sentence", () => {
    const el = build("<p>Hello <strong>brave</strong> world. Bye now.</p>");
    const weights = wrapSentencesInElement(el);
    expect(weights).toHaveLength(2);
    expect(el.querySelector("strong")?.textContent).toBe("brave");
    expect(el.textContent).toBe("Hello brave world. Bye now.");
  });

  it("never lets a sentence span cross a block (list item) boundary", () => {
    const el = build("<ul><li>Alpha. Beta.</li><li>Gamma.</li></ul>");
    const weights = wrapSentencesInElement(el);
    expect(weights).toHaveLength(3);
    const lis = el.querySelectorAll("li");
    // First li holds sentences 0 and 1; second li holds sentence 2.
    expect([...lis[0].querySelectorAll("[data-sentence]")].map((s) => s.getAttribute("data-sentence"))).toEqual([
      "0",
      "1",
    ]);
    expect([...lis[1].querySelectorAll("[data-sentence]")].map((s) => s.getAttribute("data-sentence"))).toEqual([
      "2",
    ]);
  });

  it("is idempotent (does not double-wrap)", () => {
    const el = build("<p>One. Two.</p>");
    const first = wrapSentencesInElement(el);
    const second = wrapSentencesInElement(el);
    expect(second).toEqual(first);
    expect(el.querySelectorAll("[data-sentence]")).toHaveLength(2);
  });

  it("wrapSentencesHtml returns wrapped markup + weights from an HTML string", () => {
    const { html, weights } = wrapSentencesHtml("<p>One here. Two here. Three.</p>");
    expect(weights).toHaveLength(3);
    const probe = document.createElement("div");
    probe.innerHTML = html;
    expect(probe.querySelectorAll("[data-sentence]")).toHaveLength(3);
    expect(probe.textContent).toBe("One here. Two here. Three.");
  });

  it("excludes inter-sentence whitespace from the highlighted span", () => {
    const el = build("<p>One sentence. Two sentence.</p>");
    wrapSentencesInElement(el);
    const spans = el.querySelectorAll<HTMLElement>("[data-sentence]");
    // No highlighted span carries leading/trailing whitespace — the amber tint
    // must end at the sentence's last visible glyph, not bleed across the gap.
    for (const s of spans) {
      expect(s.textContent).toBe((s.textContent ?? "").trim());
    }
    const span0 = [...spans].find((s) => s.getAttribute("data-sentence") === "0");
    expect(span0?.textContent).toBe("One sentence.");
    // The space survives as a bare text node (no char loss) but is NOT inside a
    // highlighted span.
    const gap = span0?.nextSibling;
    expect(gap?.nodeType).toBe(Node.TEXT_NODE);
    expect(gap?.textContent).toBe(" ");
    expect(el.textContent).toBe("One sentence. Two sentence.");
  });

  it("handles bare text with no block element", () => {
    const el = build("Just text here. And more.");
    const weights = wrapSentencesInElement(el);
    expect(weights).toHaveLength(2);
    expect(el.textContent).toBe("Just text here. And more.");
  });
});
