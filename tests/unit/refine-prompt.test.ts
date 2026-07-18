import { describe, it, expect } from "vitest";
import { buildRefinePrompt, REFINE_PROMPT_VERSION } from "@/lib/refine-prompt";

// The refinement transforms live IN the prompt (Gemini applies them), so the
// prompt text is the testable contract: every transform rule must be present,
// the hard prose-preservation constraint must be stated, and the user's
// custom instructions must be appended without replacing the defaults.
// The snapshot pins the full v-current prompt so any wording change is a
// deliberate, reviewed diff (the version constant must change with it).
describe("buildRefinePrompt", () => {
  const md = "# Hello\n\nSome body.";

  it("exports a version constant (stored alongside accepted refinements)", () => {
    expect(REFINE_PROMPT_VERSION).toMatch(/^v\d+$/);
  });

  it("states the hard constraint: prose is never modified", () => {
    const p = buildRefinePrompt(md);
    expect(p).toMatch(/verbatim/i);
    expect(p).toMatch(/never|not/i);
  });

  it("includes every transform rule", () => {
    const p = buildRefinePrompt(md);
    expect(p).toMatch(/Title:/); // header prefixing
    expect(p).toMatch(/Subtitle:/);
    expect(p).toMatch(/code block/i); // code-block summarization
    expect(p).toMatch(/UUID/i); // opaque identifiers
    expect(p).toMatch(/table of contents/i); // TOC collapse
    expect(p).toMatch(/formatting/i); // formatting repair
    expect(p).toMatch(/Table:/); // table → "Table: Shows …" description
  });

  it("permits paragraph split/merge + punctuation adjustments for readability", () => {
    // The owner's verbatim instruction, applied faithfully.
    const p = buildRefinePrompt(md);
    expect(p).toContain(
      "Split, merge and change paragraphs punctuation as needed to facilitate reading."
    );
  });

  it("instructs removing leaked timestamps but keeping intentional ones", () => {
    // The owner's verbatim instruction, applied faithfully.
    const p = buildRefinePrompt(md);
    expect(p).toContain(
      "Remove timestamps unless intentional as implied by the text itself"
    );
  });

  it("no longer tells the model to preserve original paragraph boundaries (rule 9 supersedes)", () => {
    // The old "keep paragraph boundaries as close to the original as possible"
    // line directly contradicts the new split/merge latitude — it must be gone.
    const p = buildRefinePrompt(md);
    expect(p).not.toMatch(/paragraph boundaries\) as close to the original/i);
  });

  it("keeps the words-preserved guarantee even while reshaping structure", () => {
    // "Words safe, structure free": grouping + punctuation may change, the
    // author's actual words never do.
    const p = buildRefinePrompt(md);
    expect(p).toMatch(/words/i);
    expect(p).toMatch(/preserved|never chang|unchanged/i);
  });

  it("embeds the snippet markdown", () => {
    expect(buildRefinePrompt(md)).toContain("# Hello");
  });

  it("appends custom instructions after the defaults without replacing them", () => {
    const p = buildRefinePrompt(md, "Also expand acronyms on first use.");
    expect(p).toContain("Also expand acronyms on first use.");
    expect(p).toMatch(/Title:/); // defaults still present
    // Custom instructions come after the default rules.
    expect(p.indexOf("Also expand acronyms")).toBeGreaterThan(p.indexOf("Title:"));
  });

  it("ignores blank custom instructions", () => {
    expect(buildRefinePrompt(md, "   ")).toBe(buildRefinePrompt(md));
  });

  it("matches the v-current snapshot (bump REFINE_PROMPT_VERSION on change)", () => {
    expect(buildRefinePrompt("SNIPPET_BODY_HERE")).toMatchSnapshot();
  });
});

describe("buildRefinePrompt — output formats", () => {
  it("text format instructs plain markdown output (for streaming)", () => {
    const p = buildRefinePrompt("# Hi", null, "text");
    expect(p).toContain("Output ONLY the refined markdown");
    expect(p).not.toContain('{"refined_markdown"');
  });

  it("json format (default) keeps the structured-output instruction", () => {
    expect(buildRefinePrompt("# Hi")).toContain('{"refined_markdown"');
  });
});

describe("cleanupRefined", () => {
  it("drops intraword ** (always scramble debris) and rejoins the word", async () => {
    const { cleanupRefined } = await import("@/lib/refine-prompt");
    expect(cleanupRefined("tuali**zation is")).toBe("tualization is");
    // Legitimate emphasis at word boundaries is untouched.
    expect(cleanupRefined("this is **bold** text")).toBe("this is **bold** text");
  });

  it("strips a whole-document code fence and collapses blank-line runs", async () => {
    const { cleanupRefined } = await import("@/lib/refine-prompt");
    expect(cleanupRefined("```markdown\nTitle: Hi\n```")).toBe("Title: Hi");
    expect(cleanupRefined("a\n\n\n\n\n\nb")).toBe("a\n\n\nb");
  });
});
