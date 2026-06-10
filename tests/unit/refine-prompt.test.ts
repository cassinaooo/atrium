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
