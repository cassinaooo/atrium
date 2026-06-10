import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { htmlToMarkdown } from "@/lib/html-to-markdown";

// Lines that are a single bare letter — the TTS-breaking artifact this fix
// targets (a drop-cap initial letter split off into its own markdown block).
function orphanLetterLines(md: string): string[] {
  return md.split("\n").filter((l) => /^[A-Za-z]$/.test(l.trim()));
}

describe("htmlToMarkdown", () => {
  it("converts bold and italic", () => {
    expect(htmlToMarkdown("<p><strong>bold</strong> and <em>italic</em></p>")).toBe(
      "**bold** and *italic*"
    );
  });

  it("converts links", () => {
    expect(htmlToMarkdown('<p>See <a href="https://x.com">this</a></p>')).toBe(
      "See [this](https://x.com)"
    );
  });

  it("converts headings using atx style", () => {
    expect(htmlToMarkdown("<h2>Title</h2>")).toBe("## Title");
  });

  it("converts unordered lists with dash markers", () => {
    const md = htmlToMarkdown("<ul><li>one</li><li>two</li></ul>");
    // turndown pads list-item content to a 4-char indent.
    expect(md).toBe("-   one\n-   two");
  });

  it("converts blockquotes", () => {
    expect(htmlToMarkdown("<blockquote><p>quoted</p></blockquote>")).toBe("> quoted");
  });

  it("preserves paragraph breaks", () => {
    expect(htmlToMarkdown("<p>first</p><p>second</p>")).toBe("first\n\nsecond");
  });

  it("returns empty string for empty/whitespace html", () => {
    expect(htmlToMarkdown("")).toBe("");
    expect(htmlToMarkdown("   ")).toBe("");
  });
});

// FM1 — drop-cap first-letter split. gwern.net (and similar paste sources) emit
// a section's drop-cap initial letter as a BARE TEXT NODE sitting immediately
// before the block it decorates, e.g.
//   <section ...>C<h1><a ...>hatbot Fixes</a></h1>   (heading)
//   ...</h1>W<p class="first-graf block">hat is to be done?</p>   (paragraph)
// Turndown faithfully serialises that split DOM into an orphan "C"/"W" block +
// a first-letter-stripped block. We rejoin the lone letter to the block it
// belongs to — fixing structure only, never the prose.
describe("htmlToMarkdown — drop-cap first-letter rejoin (FM1)", () => {
  it("rejoins a paragraph drop-cap letter", () => {
    const md = htmlToMarkdown(
      '<h1>Chatbot Fixes</h1>W<p class="first-graf block">hat is to be done?</p>'
    );
    expect(md).toContain("What is to be done?");
    expect(orphanLetterLines(md)).toEqual([]);
  });

  it("rejoins a heading drop-cap letter (linked heading)", () => {
    const md = htmlToMarkdown(
      '<section class="level1 block">C<h1 class="heading"><a href="https://x/#chatbot-fixes">hatbot Fixes</a></h1></section>'
    );
    // The heading reads "Chatbot Fixes" (whether or not the link wraps it).
    expect(md.replace(/[[\]]|\(https?:[^)]*\)/g, "")).toContain("Chatbot Fixes");
    expect(orphanLetterLines(md)).toEqual([]);
  });

  it("rejoins a heading drop-cap before a plain <h2>", () => {
    const md = htmlToMarkdown('<section style="--bsm: 11;">L<h2>aziness</h2></section>');
    expect(md).toContain("Laziness");
    expect(orphanLetterLines(md)).toEqual([]);
  });

  it("rejoins a list-item drop-cap letter", () => {
    const md = htmlToMarkdown('<ul>F<li>irst item</li><li>Second item</li></ul>');
    expect(md).toContain("First item");
    expect(md).toContain("Second item");
    expect(orphanLetterLines(md)).toEqual([]);
  });

  it("preserves every character — structural repair only, no prose loss", () => {
    const html =
      '<section style="--bsm: 1;">W<p class="first-graf">hat is to be done?</p></section>';
    const letters = (s: string) => (s.match(/[A-Za-z]/g) ?? []).length;
    expect(letters(htmlToMarkdown(html))).toBe(letters("What is to be done?"));
  });

  it("leaves normal content untouched (no false rejoins)", () => {
    expect(htmlToMarkdown("<h2>Title</h2>")).toBe("## Title");
    expect(htmlToMarkdown("<p>first</p><p>second</p>")).toBe("first\n\nsecond");
    // A lone capital that is NOT a detached pre-block letter must be preserved.
    expect(htmlToMarkdown("<p>Grade: A</p>")).toBe("Grade: A");
    expect(htmlToMarkdown("<p>End.</p><p>Next</p>")).toBe("End.\n\nNext");
  });

  it("FM2: drops <style> blocks and bare leaked CSS-rule text", () => {
    // gwern's clipboard processor serializes an injected banner's <style> as
    // text — CSS rules then land in body_markdown and TTS reads them aloud.
    const md = htmlToMarkdown(
      "<style>#banner { border: 6px solid red; }</style><p>Real prose.</p>" +
        "<p>#banner { border: 6px solid var(--GW-x); padding: 20px; } #banner #left { font-weight: bold; }</p>" +
        "<p>After.</p>"
    );
    expect(md).toContain("Real prose.");
    expect(md).toContain("After.");
    expect(md).not.toContain("border: 6px");
    expect(md).not.toContain("#banner");
  });

  it("FM2 guard never drops prose that merely mentions braces or selectors", () => {
    const md = htmlToMarkdown(
      "<p>In CSS, #banner selects an id and { } wrap declarations.</p>"
    );
    expect(md).toContain("#banner selects an id");
  });

  it("regression: real gwern excerpt has no orphan letters and intact headings", () => {
    const fixture = fileURLToPath(
      new URL("./fixtures/gwern-dropcap-excerpt.html", import.meta.url)
    );
    const md = htmlToMarkdown(readFileSync(fixture, "utf8"));
    const flat = md.replace(/[[\]]|\(https?:[^)]*\)/g, "");
    expect(flat).toContain("Chatbot Fixes");
    expect(flat).toContain("Cooperative RL");
    expect(flat).toContain("What is to be done?");
    // Headings keep their initial letter…
    expect(md).toMatch(/^#+ \[Chatbot Fixes\]/m);
    expect(md).toMatch(/^#+ \[Cooperative RL\]/m);
    // …and NO heading is left first-letter-stripped (a linked heading whose text
    // starts lowercase, e.g. "## [ooperative RL]"). This targets the broken
    // heading form specifically — gwern also links mid-word in body prose
    // ("c[ooperative …](…)"), which renders correctly and must NOT trip this.
    expect(md).not.toMatch(/^#+ +\[[a-z]/m);
    expect(orphanLetterLines(md)).toEqual([]);
  });
});
