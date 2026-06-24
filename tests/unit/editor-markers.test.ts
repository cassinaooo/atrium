import { describe, it, expect } from "vitest";
import {
  decorate,
  stripMarkers,
  toCanonicalOffset,
  renderMarkerHtml,
  SENTENCE_MARK,
  PARAGRAPH_MARK,
  PRESENTATION_SPACE,
} from "@/lib/editor-markers";

const S = SENTENCE_MARK; // ▪
const P = PARAGRAPH_MARK; // ¶
const NB = PRESENTATION_SPACE; // the (non-breaking) space placed after the marker

describe("decorate", () => {
  it("inserts ▪ (+ a presentation space) at interior sentence starts and ¶ at the paragraph end", () => {
    expect(decorate("One. Two. Three.").text).toBe(`One. ${S}${NB}Two. ${S}${NB}Three.${P}`);
  });

  it("marks each paragraph independently and keeps the blank-line separator", () => {
    expect(decorate("A. B.\n\nC. D.").text).toBe(`A. ${S}${NB}B.${P}\n\nC. ${S}${NB}D.${P}`);
  });

  it("a single-sentence paragraph gets only the trailing ¶", () => {
    expect(decorate("Hello world").text).toBe(`Hello world${P}`);
  });

  it("ignores blank/whitespace paragraphs", () => {
    expect(decorate("").text).toBe("");
    expect(decorate("   ").text).toBe("   ");
  });
});

describe("round-trip + offset map", () => {
  const samples = ["One. Two. Three.", "A. B.\n\nC. D.", "Hello world", "Mid. Edit\n\nlast."];
  it("stripMarkers undoes decorate", () => {
    for (const s of samples) expect(stripMarkers(decorate(s).text)).toBe(s);
  });

  it("map[i] round-trips through toCanonicalOffset for every canonical offset", () => {
    for (const s of samples) {
      const { text, map } = decorate(s);
      for (let i = 0; i <= s.length; i++) {
        expect(toCanonicalOffset(text, map[i])).toBe(i);
      }
    }
  });
});

describe("renderMarkerHtml", () => {
  it("wraps markers in a bronze span and escapes the prose", () => {
    const html = renderMarkerHtml(decorate("a < b. Two.").text);
    expect(html).toContain("a &lt; b.");
    expect(html).toContain(`<span class="editor-mark">${S}</span>`);
    expect(html).toContain(`<span class="editor-mark">${P}</span>`);
    // The marker glyph never leaks outside its span.
    expect(html.replace(/<span class="editor-mark">[▪¶]<\/span>/g, "")).not.toMatch(/[▪¶]/);
  });
});
