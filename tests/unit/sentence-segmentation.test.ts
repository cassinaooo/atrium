// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { planSegment } from "@/lib/sentence-segmentation";
import { markdownToSpeakableText } from "@/lib/speakable-text";
import { wrapSentencesByCounts } from "@/lib/wrap-sentences";

const pad = "with plenty of additional padding words inserted here to comfortably clear the chunk floor";
const S = (lead: string) => `${lead} ${pad} ${pad}.`;
const wc = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);

describe("planSegment", () => {
  it("splits a paragraph into one entry per sentence, offsets[0] === 0", () => {
    const s = [S("One sentence"), S("Two sentence"), S("Three here")];
    const text = s.join(" ");
    const plan = planSegment(text);
    expect(plan.offsets).toHaveLength(3);
    expect(plan.wordCounts).toHaveLength(3);
    expect(plan.weights).toHaveLength(3);
    expect(plan.offsets[0]).toBe(0);
    expect(plan.wordCounts).toEqual(s.map(wc));
    expect(plan.wordCounts.reduce((a, b) => a + b, 0)).toBe(wc(text));
  });

  it("merges sub-floor (short) sentences into one chunk", () => {
    // Two tiny sentences together are still under the ~10s floor → one chunk.
    const plan = planSegment("Hi there. Bye now.");
    expect(plan.offsets).toHaveLength(1);
  });

  it("folds a tiny block (footnote ref) into the previous sentence — by word count too", () => {
    const first = S("First"), second = S("Second");
    const plan = planSegment(`${first}\n[4]\n${second}`);
    expect(plan.offsets).toHaveLength(2);
    expect(plan.wordCounts[0]).toBe(wc(first) + wc("[4]")); // the "[4]" word joined sentence 0
    expect(plan.wordCounts[1]).toBe(wc(second));
  });

  it("treats newline-separated blocks (list items) as their own sentence streams", () => {
    const a = S("Alpha"), b = S("Beta"), g = S("Gamma");
    const plan = planSegment(`${a} ${b}\n${g}`); // block 1 has two sentences, block 2 one
    expect(plan.offsets).toHaveLength(3);
    expect(plan.wordCounts).toEqual([wc(a), wc(b), wc(g)]);
  });

  it("offsets partition the spoken text (slicing reconstructs the sentences)", () => {
    const s = [S("First one"), S("Second two"), S("Third three")];
    const text = s.join(" ");
    const plan = planSegment(text);
    const bounds = [...plan.offsets, text.length];
    let totalWords = 0;
    for (let k = 0; k < plan.offsets.length; k++) {
      const slice = text.slice(bounds[k], bounds[k + 1]);
      totalWords += wc(slice);
    }
    expect(totalWords).toBe(wc(text));
  });
});

describe("single source: planSegment offsets ↔ client spans", () => {
  // The whole point of computing the partition ONCE server-side: the word counts the
  // client applies must produce the SAME sentences the aligner folds by (the offsets).
  it("wordCounts applied to the rendered DOM reproduce the offset partition 1:1", () => {
    const s = [S("Alpha lead"), S("Beta lead"), S("Gamma lead")];
    const md = s.join(" "); // a plain paragraph: spoken text == DOM text
    const spoken = markdownToSpeakableText(md);
    const plan = planSegment(spoken);

    const el = document.createElement("div");
    el.innerHTML = `<p>${spoken}</p>`;
    wrapSentencesByCounts(el, plan.wordCounts);

    // Same number of sentence indices as offsets.
    const indices = [...new Set([...el.querySelectorAll("[data-sentence]")].map((x) => Number(x.getAttribute("data-sentence"))))].sort((a, b) => a - b);
    expect(indices).toEqual(plan.offsets.map((_, i) => i));

    // Each span-group's text matches the offset-sliced spoken text (whitespace-normalized).
    const bounds = [...plan.offsets, spoken.length];
    const norm = (t: string) => t.replace(/\s+/g, " ").trim();
    for (let k = 0; k < plan.offsets.length; k++) {
      const spanText = [...el.querySelectorAll(`[data-sentence="${k}"]`)].map((x) => x.textContent).join(" ");
      expect(norm(spanText)).toBe(norm(spoken.slice(bounds[k], bounds[k + 1])));
    }
  });
});
