// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { wrapSentencesInElement, wrapSentencesHtml } from "@/lib/wrap-sentences";

function build(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

// The reading view merges sub-floor (~10s / ≈150-weight) sentences into a single
// chunk before wrapping (chunkRanges). These tests exercise the WRAPPING mechanics
// — multiple spans, inline markup, block boundaries — so each sentence must clear
// the floor or it would collapse to one chunk. `S(lead)` builds a comfortably long
// sentence; `pad` is the filler that pushes it over.
const pad = "with plenty of additional padding words inserted here to comfortably clear the chunk floor";
const S = (lead: string) => `${lead} ${pad} ${pad}.`;

describe("wrapSentencesInElement", () => {
  it("wraps each sentence of a paragraph in a data-sentence span", () => {
    const text = `${S("One sentence")} ${S("Two sentence")} ${S("Three here")}`;
    const el = build(`<p>${text}</p>`);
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
    expect(el.textContent).toBe(text);
  });

  it("preserves inline markup inside a sentence", () => {
    const long1 = `Hello <strong>brave</strong> world ${pad} ${pad} here.`;
    const plain1 = `Hello brave world ${pad} ${pad} here.`;
    const el = build(`<p>${long1} ${S("Bye now")}</p>`);
    const weights = wrapSentencesInElement(el);
    expect(weights).toHaveLength(2);
    expect(el.querySelector("strong")?.textContent).toBe("brave");
    expect(el.textContent).toBe(`${plain1} ${S("Bye now")}`);
  });

  it("never lets a sentence span cross a block (list item) boundary", () => {
    const el = build(`<ul><li>${S("Alpha")} ${S("Beta")}</li><li>${S("Gamma")}</li></ul>`);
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
    const el = build(`<p>${S("One")} ${S("Two")}</p>`);
    const first = wrapSentencesInElement(el);
    const second = wrapSentencesInElement(el);
    expect(second).toEqual(first);
    expect(el.querySelectorAll("[data-sentence]")).toHaveLength(2);
  });

  it("wrapSentencesHtml returns wrapped markup + weights from an HTML string", () => {
    const text = `${S("One here")} ${S("Two here")} ${S("Three here")}`;
    const { html, weights } = wrapSentencesHtml(`<p>${text}</p>`);
    expect(weights).toHaveLength(3);
    const probe = document.createElement("div");
    probe.innerHTML = html;
    expect(probe.querySelectorAll("[data-sentence]")).toHaveLength(3);
    expect(probe.textContent).toBe(text);
  });

  it("excludes inter-sentence whitespace from the highlighted span", () => {
    const s0 = S("One sentence");
    const text = `${s0} ${S("Two sentence")}`;
    const el = build(`<p>${text}</p>`);
    wrapSentencesInElement(el);
    const spans = el.querySelectorAll<HTMLElement>("[data-sentence]");
    // No highlighted span carries leading/trailing whitespace — the amber tint
    // must end at the sentence's last visible glyph, not bleed across the gap.
    for (const s of spans) {
      expect(s.textContent).toBe((s.textContent ?? "").trim());
    }
    const span0 = [...spans].find((s) => s.getAttribute("data-sentence") === "0");
    expect(span0?.textContent).toBe(s0);
    // The space survives as a bare text node (no char loss) but is NOT inside a
    // highlighted span.
    const gap = span0?.nextSibling;
    expect(gap?.nodeType).toBe(Node.TEXT_NODE);
    expect(gap?.textContent).toBe(" ");
    expect(el.textContent).toBe(text);
  });

  it("folds a TINY leaf block (e.g. a footnote ref) into the previous sentence — no phantom index", () => {
    // A "[4]" block is too short to be its own sentence; it should NOT mint a new
    // index (which would be a phantom seek stop / off-by-one) — it joins the
    // previous sentence's index. Size-based, no footnote pattern.
    const el = build(`<p>${S("First")}</p><p>[4]</p><p>${S("Second")}</p>`);
    const weights = wrapSentencesInElement(el);
    expect(weights).toHaveLength(2); // two real sentences; the tiny block added none
    const idxs = [...new Set([...el.querySelectorAll("[data-sentence]")].map((s) => s.getAttribute("data-sentence")))];
    expect(idxs).toEqual(["0", "1"]); // contiguous — the tiny block ate no index
    // The "[4]" block IS wrapped now, but with the PREVIOUS sentence's index (0).
    const ps = el.querySelectorAll("p");
    expect(ps[1].querySelector("[data-sentence]")?.getAttribute("data-sentence")).toBe("0");
    expect(el.textContent).toContain("[4]");
  });

  it("folds various tiny blocks (numbers, one-word lines) the same way — purely by size", () => {
    for (const tiny of ["[12]", "(4)", "5.", "Yes."]) {
      const el = build(`<p>${S("Lead")}</p><p>${tiny}</p><p>${S("Tail")}</p>`);
      expect(wrapSentencesInElement(el)).toHaveLength(2); // only the two long sentences
    }
  });

  it("keeps an INLINE marker as part of its sentence (the block isn't tiny)", () => {
    const el = build(`<p>Some real ${"padding words ".repeat(8)}sentence [4] continues to the end here.</p>`);
    const weights = wrapSentencesInElement(el);
    expect(weights.length).toBeGreaterThanOrEqual(1);
    expect(el.querySelectorAll("[data-sentence]").length).toBeGreaterThan(0);
    expect(el.textContent).toContain("[4]");
  });

  it("handles bare text with no block element", () => {
    const text = `${S("Just text here")} ${S("And more")}`;
    const el = build(text);
    const weights = wrapSentencesInElement(el);
    expect(weights).toHaveLength(2);
    expect(el.textContent).toBe(text);
  });
});
