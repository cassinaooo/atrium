import { describe, it, expect } from "vitest";
import { snippetAudioUrl, snippetToTrack } from "@/lib/snippet-audio";

describe("snippetAudioUrl", () => {
  it("builds the content-addressed TTS URL", () => {
    expect(snippetAudioUrl("abc", "deadbeef")).toBe("/api/snippets/abc/tts?v=deadbeef");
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
