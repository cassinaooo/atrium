import { describe, it, expect } from "vitest";
import { audioVersionForSnippet, spokenTextForSnippet } from "@/lib/audio-cache";

// Cache/replay contract for refinement: the TTS cache key derives from
// WHICHEVER markdown is actively read (refined when present, else original).
//  - accepting a refinement => new spoken text => new hash => cache miss =>
//    fresh TTS generation (correct: the content changed)
//  - reverting (refined_markdown = null) => the ORIGINAL hash again => the
//    previously generated original audio is still a cache hit.
const base = { body_markdown: "# Hello\n\nSome body.", speech_text: null };

describe("refined snippet -> audio version", () => {
  it("spoken text derives from refined_markdown when present", () => {
    const spoken = spokenTextForSnippet({ ...base, refined_markdown: "Title: Hello\n\nSome body." });
    expect(spoken).toContain("Title: Hello");
  });

  it("spoken text falls back to body_markdown when unrefined", () => {
    expect(spokenTextForSnippet({ ...base, refined_markdown: null })).toBe(
      spokenTextForSnippet(base)
    );
  });

  it("a hand-tuned speech_text override still wins over the refinement", () => {
    const spoken = spokenTextForSnippet({
      ...base,
      speech_text: "Custom override.",
      refined_markdown: "Title: Hello",
    });
    expect(spoken).toBe("Custom override.");
  });

  it("refining changes the audio version; reverting restores the original one", () => {
    const original = audioVersionForSnippet(base);
    const refined = audioVersionForSnippet({ ...base, refined_markdown: "Title: Hello\n\nSome body." });
    const reverted = audioVersionForSnippet({ ...base, refined_markdown: null });

    expect(refined).not.toBe(original); // new content -> new key -> regenerate
    expect(reverted).toBe(original); // revert -> original audio still cached
  });
});
