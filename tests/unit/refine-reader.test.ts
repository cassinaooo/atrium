import { describe, it, expect } from "vitest";
import { completedRefinedMarkdown } from "@/lib/refine-reader";
import { readerPropsFromMarkdown } from "@/lib/reader-props";
import { previewSegmentTrack } from "@/lib/snippet-audio";

// Each paragraph must clear the ~30s paragraph-coalescing floor (plan-reading) or
// neighbours would merge into one segment — so pad every block well past it.
const para = (lead: string) =>
  `${lead} ` +
  "This clause pads the paragraph comfortably past the coalescing floor so it remains its own reading segment. ".repeat(
    6
  );

const P0 = para("First paragraph about the lighthouse keeper and his quiet duty.");
const P1 = para("Second paragraph about the ships passing safely in the night.");
const P2 = para("Third paragraph about the storms that battered the old tower.");

describe("completedRefinedMarkdown — only completed paragraphs while streaming", () => {
  it("excludes the in-progress final block while streaming", () => {
    // The model has emitted P0, the P0→P1 break, and is part-way through P1.
    const mid = `${P0}\n\n${P1.slice(0, 40)}`;
    const done = completedRefinedMarkdown(mid, true);
    // Only the completed paragraph (P0) survives; the partial tail is dropped.
    expect(done).toBe(P0.trim());
    expect(done).not.toContain(P1.slice(0, 40));
  });

  it("grows monotonically as each paragraph break arrives", () => {
    const after0 = `${P0}\n\n${P1.slice(0, 20)}`; // P0 complete, P1 partial
    const after1 = `${P0}\n\n${P1}\n\n${P2.slice(0, 20)}`; // P0,P1 complete, P2 partial
    const n0 = readerPropsFromMarkdown(completedRefinedMarkdown(after0, true)).segments.length;
    const n1 = readerPropsFromMarkdown(completedRefinedMarkdown(after1, true)).segments.length;
    expect(n0).toBe(1);
    expect(n1).toBe(2);
  });

  it("keeps an already-completed paragraph byte-stable as the stream grows", () => {
    const early = completedRefinedMarkdown(`${P0}\n\n${P1.slice(0, 10)}`, true);
    const later = completedRefinedMarkdown(`${P0}\n\n${P1}\n\n${P2.slice(0, 10)}`, true);
    const seg0Early = readerPropsFromMarkdown(early).segments[0];
    const seg0Later = readerPropsFromMarkdown(later).segments[0];
    // Same spoken content ⇒ same content-addressed audio version ⇒ stable cache + track.
    expect(seg0Later.audioVersion).toBe(seg0Early.audioVersion);
  });

  it("returns nothing until the first paragraph break exists", () => {
    expect(completedRefinedMarkdown(P0.slice(0, 50), true)).toBe("");
  });

  it("includes every paragraph once the stream is done (streaming=false)", () => {
    const full = `${P0}\n\n${P1}\n\n${P2}`;
    const segs = readerPropsFromMarkdown(completedRefinedMarkdown(full, false)).segments;
    expect(segs.length).toBe(3);
  });
});

describe("readerPropsFromMarkdown — same derivation as readerPropsFromSnippet", () => {
  it("derives per-paragraph reading segments (html + audioVersion + weights) from raw markdown", () => {
    const props = readerPropsFromMarkdown(`${P0}\n\n${P1}`);
    expect(props.segments.length).toBe(2);
    for (const s of props.segments) {
      expect(typeof s.html).toBe("string");
      expect(typeof s.audioVersion).toBe("string");
      expect(s.audioVersion.length).toBeGreaterThan(0);
      expect(Array.isArray(s.wordCounts)).toBe(true);
      expect(Array.isArray(s.weights)).toBe(true);
    }
  });
});

describe("previewSegmentTrack — content-addressed audio track for a streamed paragraph", () => {
  it("carries the spoken text in the body so the engine streams synth-on-miss, grouped to the snippet", () => {
    const spoken = "First paragraph about the lighthouse keeper.";
    const track = previewSegmentTrack("snip-1", "My Title", 3, spoken);
    // The URL is content-stable (v = browser clip hash) so the engine's warmed-set +
    // in-order-append retry work; the spoken text rides the POST body so the preview
    // route can synthesize-on-miss (a plain GET can't reverse a hash to text).
    expect(track.url).toMatch(/^\/api\/tts\/preview\?stream=1&v=[0-9a-z]+$/);
    expect(track.body).toBe(JSON.stringify({ text: spoken }));
    // Same v for the same spoken content (stable across stream growth).
    expect(previewSegmentTrack("x", "y", 0, spoken).url).toBe(
      previewSegmentTrack("z", "w", 9, spoken).url
    );
    // groupId === snippetId so passageOwnsTrack + paragraph-highlight + the seamless
    // post-promote handoff all work (the preview clipKey === the snippet route's clipKey).
    expect(track.groupId).toBe("snip-1");
    expect(track.segmentIndex).toBe(3);
    expect(track.title).toBe("My Title");
  });
});
