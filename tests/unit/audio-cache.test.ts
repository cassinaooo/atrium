import { describe, it, expect, vi, beforeEach } from "vitest";
import { audioCacheKey, spokenTextForSnippet, audioVersionForSnippet } from "@/lib/audio-cache";

describe("audioCacheKey", () => {
  it("is deterministic for identical inputs", () => {
    expect(audioCacheKey("hello", "Orion", "m1")).toBe(audioCacheKey("hello", "Orion", "m1"));
  });

  it("is a 64-char hex sha256", () => {
    expect(audioCacheKey("hello", "Orion", "m1")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("changes when the text, voice, or model changes", () => {
    const base = audioCacheKey("hello", "Orion", "m1");
    expect(audioCacheKey("hello!", "Orion", "m1")).not.toBe(base); // text
    expect(audioCacheKey("hello", "Charon", "m1")).not.toBe(base); // voice
    expect(audioCacheKey("hello", "Orion", "m2")).not.toBe(base); // model
  });
});

describe("spokenTextForSnippet", () => {
  it("uses the speech_text override verbatim when set", () => {
    expect(spokenTextForSnippet({ speech_text: "Say this exactly.", body_markdown: "# Other" })).toBe(
      "Say this exactly."
    );
  });

  it("derives from markdown (no markup) when there is no override", () => {
    const out = spokenTextForSnippet({ speech_text: null, body_markdown: "# Title\n\n**bold** word" });
    expect(out).toContain("Title");
    expect(out).toContain("bold");
    expect(out).not.toContain("#");
    expect(out).not.toContain("*");
  });

  it("treats a blank override as no override (derives instead)", () => {
    const out = spokenTextForSnippet({ speech_text: "   ", body_markdown: "Hello body" });
    expect(out).toBe("Hello body");
  });
});

describe("audioVersionForSnippet", () => {
  it("is a stable 64-char hex token for the same content", () => {
    const s = { speech_text: null, body_markdown: "Same content" };
    const v = audioVersionForSnippet(s);
    expect(v).toMatch(/^[0-9a-f]{64}$/);
    expect(audioVersionForSnippet({ ...s })).toBe(v);
  });

  it("changes when the body changes (so the cache URL busts on edit)", () => {
    const before = audioVersionForSnippet({ speech_text: null, body_markdown: "First version" });
    const after = audioVersionForSnippet({ speech_text: null, body_markdown: "Edited version" });
    expect(after).not.toBe(before);
  });

  it("changes when an override is set", () => {
    const derived = audioVersionForSnippet({ speech_text: null, body_markdown: "Body" });
    const overridden = audioVersionForSnippet({ speech_text: "Custom spoken text", body_markdown: "Body" });
    expect(overridden).not.toBe(derived);
  });
});

// Storage round-trip with a mocked Supabase client — no real bucket needed.
const download = vi.fn();
const upload = vi.fn();
vi.mock("@/lib/supabase", () => ({
  createServiceClient: () => ({ storage: { from: () => ({ download, upload }) } }),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

describe("getCachedAudio / putCachedAudio", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the bytes on a hit", async () => {
    const bytes = Buffer.from([1, 2, 3, 4]);
    download.mockResolvedValue({ data: { arrayBuffer: async () => bytes }, error: null });
    const { getCachedAudio } = await import("@/lib/audio-cache");
    const out = await getCachedAudio("abc");
    expect(out?.equals(bytes)).toBe(true);
  });

  it("returns null on a miss (storage error)", async () => {
    download.mockResolvedValue({ data: null, error: { message: "not found" } });
    const { getCachedAudio } = await import("@/lib/audio-cache");
    expect(await getCachedAudio("abc")).toBeNull();
  });

  it("uploads as audio/mp4 with upsert and never throws on error", async () => {
    upload.mockResolvedValue({ error: { message: "boom" } });
    const { putCachedAudio } = await import("@/lib/audio-cache");
    await expect(putCachedAudio("abc", Buffer.from([1]))).resolves.toBeUndefined();
    expect(upload).toHaveBeenCalledWith(
      "abc.m4a",
      expect.anything(),
      expect.objectContaining({ contentType: "audio/mp4", upsert: true })
    );
  });
});
