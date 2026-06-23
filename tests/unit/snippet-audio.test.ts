import { describe, it, expect } from "vitest";
import { snippetAudioUrl, snippetToTrack, segmentTracks, passageOwnsTrack } from "@/lib/snippet-audio";

describe("passageOwnsTrack", () => {
  it("matches the passage's own paragraph queue", () => {
    expect(passageOwnsTrack("snipA", "snipA")).toBe(true);
  });
  it("matches the passage's refine-preview queue", () => {
    expect(passageOwnsTrack("refine-preview:snipA", "snipA")).toBe(true);
  });
  it("rejects another passage's track and undefined groupId", () => {
    expect(passageOwnsTrack("snipB", "snipA")).toBe(false);
    expect(passageOwnsTrack("refine-preview:snipB", "snipA")).toBe(false);
    expect(passageOwnsTrack(undefined, "snipA")).toBe(false);
  });
});

describe("snippetAudioUrl", () => {
  it("builds the content-addressed TTS URL", () => {
    expect(snippetAudioUrl("abc", "deadbeef")).toBe("/api/snippets/abc/tts?v=deadbeef");
  });

  it("appends &seg=N for a paragraph", () => {
    expect(snippetAudioUrl("abc", "v1", { seg: 2 })).toBe("/api/snippets/abc/tts?v=v1&seg=2");
  });
});

describe("segmentTracks", () => {
  it("builds a paragraph queue tagged with groupId + segmentIndex, titled by the snippet", () => {
    const tracks = segmentTracks("snipA", "My Snippet", [
      { audioVersion: "v0" },
      { audioVersion: "v1" },
    ]);
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toMatchObject({ id: "snipA#0", groupId: "snipA", segmentIndex: 0 });
    expect(tracks[0].url).toBe("/api/snippets/snipA/tts?v=v0&seg=0");
    // Every paragraph track carries the snippet title (drives "{title} - n/total").
    expect(tracks[0].title).toBe("My Snippet");
    expect(tracks[1].title).toBe("My Snippet");
    expect(tracks[1].segmentIndex).toBe(1);
  });

  it("falls back to 'Untitled snippet' when the title is empty", () => {
    const tracks = segmentTracks("s", "", [{ audioVersion: "v" }]);
    expect(tracks[0].title).toBe("Untitled snippet");
  });
});

describe("snippetToTrack", () => {
  it("maps a snippet to a queue track", () => {
    const t = snippetToTrack({ id: "id1", title: "Hello", audioVersion: "v123" });
    expect(t).toEqual({ id: "id1", title: "Hello", url: "/api/snippets/id1/tts?v=v123" });
  });

  it("falls back to 'Untitled snippet' when title is empty", () => {
    expect(snippetToTrack({ id: "id1", title: "", audioVersion: "v" }).title).toBe("Untitled snippet");
  });
});
