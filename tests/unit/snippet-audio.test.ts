import { describe, it, expect } from "vitest";
import { snippetAudioUrl, snippetToTrack, segmentTracks } from "@/lib/snippet-audio";

describe("snippetAudioUrl", () => {
  it("builds the content-addressed TTS URL", () => {
    expect(snippetAudioUrl("abc", "deadbeef")).toBe("/api/snippets/abc/tts?v=deadbeef");
  });

  it("appends &seg=N for a paragraph", () => {
    expect(snippetAudioUrl("abc", "v1", { seg: 2 })).toBe("/api/snippets/abc/tts?v=v1&seg=2");
  });
});

describe("segmentTracks", () => {
  it("builds a paragraph queue tagged with groupId + segmentIndex", () => {
    const tracks = segmentTracks("snipA", [{ audioVersion: "v0" }, { audioVersion: "v1", label: "Intro" }]);
    expect(tracks).toHaveLength(2);
    expect(tracks[0]).toMatchObject({ id: "snipA#0", groupId: "snipA", segmentIndex: 0 });
    expect(tracks[0].url).toBe("/api/snippets/snipA/tts?v=v0&seg=0");
    expect(tracks[1].title).toBe("Intro");
    expect(tracks[1].segmentIndex).toBe(1);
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
