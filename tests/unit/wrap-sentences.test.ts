// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { wrapSentencesByCounts, wrapSentencesHtml } from "@/lib/wrap-sentences";

function build(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

// Whitespace-word count of a sentence (the unit `planReading` hands the wrapper).
const wc = (s: string) => s.trim().split(/\s+/).length;

// The wrapper no longer SEGMENTS — it APPLIES a server-computed partition expressed
// as per-sentence word counts (see plan-reading.ts). These tests build the
// counts from known sentence texts and assert the DOM is wrapped to match.
const pad = "with plenty of additional padding words inserted here to comfortably clear the chunk floor";
const S = (lead: string) => `${lead} ${pad} ${pad}.`;

describe("wrapSentencesByCounts", () => {
  it("wraps each sentence's words in a data-sentence span, by count", () => {
    const s = [S("One sentence"), S("Two sentence"), S("Three here")];
    const text = s.join(" ");
    const el = build(`<p>${text}</p>`);
    wrapSentencesByCounts(el, s.map(wc));
    const spans = el.querySelectorAll("[data-sentence]");
    expect([...new Set([...spans].map((x) => x.getAttribute("data-sentence")))]).toEqual(["0", "1", "2"]);
    expect(el.textContent).toBe(text); // no text lost
  });

  it("preserves inline markup inside a sentence", () => {
    const plain1 = `Hello brave world ${pad} ${pad} here.`;
    const html1 = `Hello <strong>brave</strong> world ${pad} ${pad} here.`;
    const s2 = S("Bye now");
    const el = build(`<p>${html1} ${s2}</p>`);
    wrapSentencesByCounts(el, [wc(plain1), wc(s2)]);
    expect(el.querySelector("strong")?.textContent).toBe("brave");
    expect(el.textContent).toBe(`${plain1} ${s2}`);
  });

  it("never lets a sentence span cross a block (list item) boundary", () => {
    const a = S("Alpha"), b = S("Beta"), g = S("Gamma");
    const el = build(`<ul><li>${a} ${b}</li><li>${g}</li></ul>`);
    // Counts align to block word totals (planReading guarantees this), so the global
    // word walk lands sentence boundaries exactly on the <li> boundary.
    wrapSentencesByCounts(el, [wc(a), wc(b), wc(g)]);
    const lis = el.querySelectorAll("li");
    expect([...lis[0].querySelectorAll("[data-sentence]")].map((x) => x.getAttribute("data-sentence"))).toEqual(["0", "1"]);
    expect([...lis[1].querySelectorAll("[data-sentence]")].map((x) => x.getAttribute("data-sentence"))).toEqual(["2"]);
  });

  it("is idempotent (does not double-wrap)", () => {
    const s = [S("One"), S("Two")];
    const el = build(`<p>${s.join(" ")}</p>`);
    wrapSentencesByCounts(el, s.map(wc));
    const after1 = el.querySelectorAll("[data-sentence]").length;
    wrapSentencesByCounts(el, s.map(wc));
    expect(el.querySelectorAll("[data-sentence]").length).toBe(after1);
  });

  it("excludes inter-sentence whitespace from the highlighted span", () => {
    const s0 = S("One sentence"), s1 = S("Two sentence");
    const text = `${s0} ${s1}`;
    const el = build(`<p>${text}</p>`);
    wrapSentencesByCounts(el, [wc(s0), wc(s1)]);
    const spans = el.querySelectorAll<HTMLElement>("[data-sentence]");
    for (const s of spans) expect(s.textContent).toBe((s.textContent ?? "").trim());
    const span0 = [...spans].find((s) => s.getAttribute("data-sentence") === "0");
    expect(span0?.textContent).toBe(s0);
    const gap = span0?.nextSibling;
    expect(gap?.nodeType).toBe(Node.TEXT_NODE);
    expect(gap?.textContent).toBe(" ");
    expect(el.textContent).toBe(text);
  });

  it("applies a tiny-block fold given by the counts (footnote ref joins the previous sentence)", () => {
    // planReading folds a tiny "[4]" block into the previous sentence, so its word is
    // part of sentence 0's count. The wrapper must then wrap "[4]" with index 0.
    const first = S("First"), second = S("Second");
    const el = build(`<p>${first}</p><p>[4]</p><p>${second}</p>`);
    wrapSentencesByCounts(el, [wc(first) + 1, wc(second)]); // +1 = the "[4]" word
    const ps = el.querySelectorAll("p");
    expect(ps[1].querySelector("[data-sentence]")?.getAttribute("data-sentence")).toBe("0");
    expect([...new Set([...el.querySelectorAll("[data-sentence]")].map((x) => x.getAttribute("data-sentence")))]).toEqual(["0", "1"]);
    expect(el.textContent).toContain("[4]");
  });

  it("wrapSentencesHtml returns wrapped markup from an HTML string + counts", () => {
    const s = [S("One here"), S("Two here"), S("Three here")];
    const { html } = wrapSentencesHtml(`<p>${s.join(" ")}</p>`, s.map(wc));
    const probe = document.createElement("div");
    probe.innerHTML = html;
    expect(probe.querySelectorAll("[data-sentence]")).toHaveLength(3);
    expect(probe.textContent).toBe(s.join(" "));
  });

  it("with markers: ▪ before interior sentences, ¶ at the paragraph end, prose intact", () => {
    const s = [S("One here"), S("Two here"), S("Three here")];
    const { html } = wrapSentencesHtml(`<p>${s.join(" ")}</p>`, s.map(wc), { markers: true });
    const probe = document.createElement("div");
    probe.innerHTML = html;
    const marks = [...probe.querySelectorAll(".reader-mark")].map((m) => m.textContent);
    // Two interior ▪ (before sentence 1 and 2, NOT sentence 0) + one trailing ¶.
    expect(marks).toEqual(["▪", "▪", "¶"]);
    // Markers are aria-hidden and carry no data-sentence (highlight/tap ignore them).
    expect(probe.querySelectorAll(".reader-mark[data-sentence]")).toHaveLength(0);
    // The canonical prose is untouched (markers are extra nodes, not edits to the text).
    expect(probe.querySelectorAll("[data-sentence]")).toHaveLength(3);
    expect(probe.textContent?.replace(/[▪¶]/g, "")).toBe(s.join(" "));
  });

  it("markers: inline formatting inside a sentence gets NO ▪ (only true sentence boundaries)", () => {
    // A <strong> run splits one sentence across three text nodes → three spans with
    // the SAME data-sentence index. Markers must key off the sentence PARTITION
    // (index changes), not span adjacency — else squares appear mid-sentence at
    // every formatting boundary.
    const plain1 = `Alpha beta <strong>gamma</strong> delta ${pad} ${pad}.`;
    const flat1 = `Alpha beta gamma delta ${pad} ${pad}.`;
    const s2 = S("Second sentence");
    const { html } = wrapSentencesHtml(`<p>${plain1} ${s2}</p>`, [wc(flat1), wc(s2)], { markers: true });
    const probe = document.createElement("div");
    probe.innerHTML = html;
    // Exactly ONE interior ▪ (the real boundary before sentence 2) + one ¶.
    expect([...probe.querySelectorAll(".reader-mark")].map((m) => m.textContent)).toEqual(["▪", "¶"]);
    // And that ▪ sits before sentence 1's first span, not inside sentence 0.
    const mark = probe.querySelector(".reader-mark")!;
    const next = mark.nextElementSibling;
    expect(next?.getAttribute("data-sentence")).toBe("1");
  });

  it("markers: the onboarding sample — bold 'can' mid-sentence produces no squares", () => {
    // The literal repro from the default passage: squares appeared around **can**.
    const html0 =
      "The audio helps you stay focused when you <strong>can</strong> be on your screen. " +
      "The playing sentence is automatically highlighted so you can follow the reader along at all times.";
    const s0 = "The audio helps you stay focused when you can be on your screen.";
    const s1 = "The playing sentence is automatically highlighted so you can follow the reader along at all times.";
    const { html } = wrapSentencesHtml(`<p>${html0}</p>`, [wc(s0), wc(s1)], { markers: true });
    const probe = document.createElement("div");
    probe.innerHTML = html;
    const marks = [...probe.querySelectorAll(".reader-mark")].map((m) => m.textContent);
    // One true sentence boundary → one ▪; one paragraph end → one ¶. No squares
    // around the bold run.
    expect(marks).toEqual(["▪", "¶"]);
    // No marker directly touches the <strong> element.
    const strong = probe.querySelector("strong")!;
    expect(strong.previousElementSibling?.classList.contains("reader-mark") ?? false).toBe(false);
    expect(strong.nextElementSibling?.classList.contains("reader-mark") ?? false).toBe(false);
  });

  it("markers group per block — a new paragraph's first sentence gets no leading ▪", () => {
    const s = [S("Aaa one"), S("Bbb two")];
    const { html } = wrapSentencesHtml(`<p>${s[0]}</p><p>${s[1]}</p>`, s.map(wc), { markers: true });
    const probe = document.createElement("div");
    probe.innerHTML = html;
    // Each paragraph: one sentence → no interior ▪, just a trailing ¶. So two ¶, no ▪.
    expect([...probe.querySelectorAll(".reader-mark")].map((m) => m.textContent)).toEqual(["¶", "¶"]);
  });

  it("handles bare text with no block element", () => {
    const s = [S("Just text here"), S("And more")];
    const text = s.join(" ");
    const el = build(text);
    wrapSentencesByCounts(el, s.map(wc));
    expect([...new Set([...el.querySelectorAll("[data-sentence]")].map((x) => x.getAttribute("data-sentence")))]).toEqual(["0", "1"]);
    expect(el.textContent).toBe(text);
  });

  it("counts a word that SPANS text nodes (inline link + adjacent punctuation) as ONE", () => {
    // Regression (the §23 highlight drift): an inline <a> immediately followed by a
    // comma puts "First" and "," in SEPARATE text nodes. planReading counts the
    // flattened spoken text where "First," is one word, so the DOM walk must too —
    // else every later sentence's span shifts by one. Flattened sentences here:
    //   s0 = "First, alpha beta gamma delta."  (5 words: First, alpha beta gamma delta.)
    //   s1 = "Second epsilon zeta eta theta."  (5 words)
    const el = build(`<p><a href="#">First</a>, alpha beta gamma delta. Second epsilon zeta eta theta.</p>`);
    wrapSentencesByCounts(el, [5, 5]);
    const byIdx: Record<string, string> = {};
    el.querySelectorAll("[data-sentence]").forEach((s) => {
      const k = s.getAttribute("data-sentence")!;
      byIdx[k] = (byIdx[k] ?? "") + s.textContent;
    });
    // The comma continues "First" (same sentence 0), and sentence 0 reaches "delta."
    // (it would stop at "gamma" with the per-node off-by-one bug).
    expect(byIdx["0"]).toContain("First");
    expect(byIdx["0"]).toContain("delta.");
    expect(byIdx["0"]).not.toContain("Second");
    expect(byIdx["1"]).toContain("Second");
    expect(byIdx["1"]).not.toContain("delta.");
    expect(el.textContent).toBe("First, alpha beta gamma delta. Second epsilon zeta eta theta.");
  });

  it("no counts → no spans (degrades to plain text)", () => {
    const el = build(`<p>${S("Lonely")}</p>`);
    wrapSentencesByCounts(el, []);
    expect(el.querySelectorAll("[data-sentence]")).toHaveLength(0);
  });
});
