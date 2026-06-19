// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { planReading } from "@/lib/plan-reading";
import { wrapSentencesByCounts } from "@/lib/wrap-sentences";

const pad = "with plenty of additional padding words inserted here to comfortably clear the chunk floor";
const S = (lead: string) => `${lead} ${pad} ${pad}.`; // one comfortably-over-floor sentence
const wc = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

describe("planReading", () => {
  it("one segment per paragraph (blank-line split), NO short-segment merge", () => {
    // Two short paragraphs that the OLD pipeline would have coalesced — now each is
    // its own segment.
    const segs = planReading(`Short one here.\n\nShort two here.`);
    expect(segs).toHaveLength(2);
    expect(segs[0].spoken).toContain("Short one");
    expect(segs[1].spoken).toContain("Short two");
  });

  it("does NOT split a single paragraph on soft (single-\\n) wraps", () => {
    const segs = planReading(`a soft-wrapped line\nstill the same paragraph here`);
    expect(segs).toHaveLength(1);
  });

  it("drops non-spoken blocks (hr / empty) for free — no sentences, no segment", () => {
    const segs = planReading(`${S("Real one")}\n\n---\n\n${S("Real two")}`);
    expect(segs).toHaveLength(2); // the `---` produced no spoken text → dropped
    expect(planReading("")).toEqual([]);
    expect(planReading("   \n\n  ")).toEqual([]);
  });

  it("coalesces sub-floor sentences within a paragraph into one chunk", () => {
    const seg = planReading("Hi there. Bye now.")[0];
    expect(seg.offsets).toHaveLength(1); // both tiny → merged
  });

  it("a lone footnote marker folds into a neighbour (no special-case needed)", () => {
    // "[5]" on its own line in a paragraph is a 1-token sentence → short-sentence
    // coalesce merges it; no dedicated tiny-block rule.
    const seg = planReading(`${S("Lead")}\n[5]\n${S("Tail")}`)[0];
    // 2 real chunks; the [5] didn't mint a third.
    expect(seg.offsets.length).toBeLessThanOrEqual(2);
  });

  it("offsets start at 0 and partition the spoken text; counts sum to total words", () => {
    const s = [S("First one"), S("Second two"), S("Third three")];
    const seg = planReading(s.join(" "))[0];
    expect(seg.offsets[0]).toBe(0);
    expect(seg.offsets).toHaveLength(3);
    expect(seg.wordCounts.reduce((a, b) => a + b, 0)).toBe(wc(seg.spoken));
  });

  it("splits a paragraph over the 180s cap at chunk boundaries (never mid-chunk)", () => {
    // ~16 over-floor sentences ≈ 190s in ONE paragraph (no blank lines).
    const sentences = Array.from({ length: 16 }, (_, i) => S(`Sentence number ${i + 1}`));
    const segs = planReading(sentences.join(" "));
    expect(segs.length).toBeGreaterThan(1); // got split
    const secs = segs.map((s) => s.weights.reduce((a, b) => a + b, 0) / 15);
    // Every piece is within the cap...
    for (const sec of secs) expect(sec).toBeLessThanOrEqual(180);
    // ...and roughly BALANCED — no tiny tail (greedy-fill would give ~180 + ~12).
    expect(Math.min(...secs)).toBeGreaterThan(0.6 * Math.max(...secs));
    // No chunk was lost across the split.
    const totalChunks = segs.reduce((a, s) => a + s.offsets.length, 0);
    expect(totalChunks).toBe(16);
  });
});

describe("single source: planReading wordCounts ↔ client spans", () => {
  it("wordCounts applied to the rendered DOM reproduce the offset partition 1:1", () => {
    const s = [S("Alpha lead"), S("Beta lead"), S("Gamma lead")];
    const seg = planReading(s.join(" "))[0];
    const el = document.createElement("div");
    el.innerHTML = `<p>${seg.spoken}</p>`; // plain paragraph: DOM text == spoken
    wrapSentencesByCounts(el, seg.wordCounts);

    const indices = [...new Set([...el.querySelectorAll("[data-sentence]")].map((x) => Number(x.getAttribute("data-sentence"))))].sort((a, b) => a - b);
    expect(indices).toEqual(seg.offsets.map((_, i) => i));

    const bounds = [...seg.offsets, seg.spoken.length];
    const norm = (t: string) => t.replace(/\s+/g, " ").trim();
    for (let k = 0; k < seg.offsets.length; k++) {
      const spanText = [...el.querySelectorAll(`[data-sentence="${k}"]`)].map((x) => x.textContent).join(" ");
      expect(norm(spanText)).toBe(norm(seg.spoken.slice(bounds[k], bounds[k + 1])));
    }
  });
});
