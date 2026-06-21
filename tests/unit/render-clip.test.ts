import { describe, it, expect } from "vitest";
import { renderClip, renderClips } from "@/lib/render-clip";
import { audioCacheKey } from "@/lib/audio-cache";
import { alignObjectKey, offsetsTag } from "@/lib/alignment";
import { DEFAULT_VOICE, TTS_MODEL } from "@/lib/tts-config";
import { planReading } from "@/lib/plan-reading";
import { readingMarkdown } from "@/lib/reading-markdown";

// renderClip is the single identity source shared by the /tts + /align routes and the
// marker stream. These guard that its keys are EXACTLY what those layers expect (a
// content-addressed audio key + the re-chunk-aware alignment key) so the pipeline keys
// off one value and the routes can't drift apart.

const snippet = {
  body_markdown:
    "Hello world. This is the first paragraph, with two sentences.\n\n" +
    "A second paragraph here. It also has a couple of sentences to chunk.",
  refined_markdown: null,
};

describe("renderClip", () => {
  it("derives clipKey = audioCacheKey(spoken, voice, model)", () => {
    const clip = renderClip(snippet, 0)!;
    expect(clip).not.toBeNull();
    expect(clip.clipKey).toBe(audioCacheKey(clip.spoken, DEFAULT_VOICE, TTS_MODEL));
  });

  it("derives alignKey = alignObjectKey(clipKey, offsetsTag(offsets)) — re-chunk-aware", () => {
    const clip = renderClip(snippet, 0)!;
    expect(clip.alignKey).toBe(alignObjectKey(clip.clipKey, offsetsTag(clip.offsets)));
  });

  it("matches the segment that planReading + readingMarkdown produce", () => {
    const segments = planReading(readingMarkdown(snippet));
    const clip = renderClip(snippet, 1)!;
    expect(clip.seg).toBe(1);
    expect(clip.spoken).toBe(segments[1].spoken);
    expect(clip.offsets).toEqual(segments[1].offsets);
    expect(clip.weights).toEqual(segments[1].weights);
    expect(clip.wordCounts).toEqual(segments[1].wordCounts);
  });

  it("respects the refinement read-path (refined_markdown drives spoken)", () => {
    const refined = { body_markdown: "ORIGINAL body text.", refined_markdown: "Refined spoken text here." };
    const clip = renderClip(refined, 0)!;
    expect(clip.spoken).toContain("Refined");
    expect(clip.spoken).not.toContain("ORIGINAL");
  });

  it("returns null for out-of-range / invalid seg", () => {
    expect(renderClip(snippet, -1)).toBeNull();
    expect(renderClip(snippet, 1.5)).toBeNull();
    expect(renderClip(snippet, 999)).toBeNull();
  });

  it("is deterministic", () => {
    expect(renderClip(snippet, 0)).toEqual(renderClip(snippet, 0));
  });
});

describe("renderClips", () => {
  it("returns one clip per planReading segment, seg-indexed, identical to renderClip", () => {
    const all = renderClips(snippet);
    expect(all.length).toBe(planReading(readingMarkdown(snippet)).length);
    expect(all.length).toBeGreaterThanOrEqual(2);
    all.forEach((c, i) => {
      expect(c.seg).toBe(i);
      expect(c).toEqual(renderClip(snippet, i));
    });
  });
});
