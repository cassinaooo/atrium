import { describe, it, expect, vi, beforeEach } from "vitest";
import { audioCacheKey } from "@/lib/audio-cache";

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

// Storage round-trip with a mocked Supabase client — no real bucket needed.
const download = vi.fn();
const upload = vi.fn();
vi.mock("@/lib/supabase", () => ({
  createServiceClient: () => ({ storage: { from: () => ({ download, upload }) } }),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

describe("getCachedMp3 / putCachedMp3", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the bytes on a hit", async () => {
    const bytes = Buffer.from([1, 2, 3, 4]);
    download.mockResolvedValue({ data: { arrayBuffer: async () => bytes }, error: null });
    const { getCachedMp3 } = await import("@/lib/audio-cache");
    const out = await getCachedMp3("abc");
    expect(out?.equals(bytes)).toBe(true);
  });

  it("returns null on a miss (storage error)", async () => {
    download.mockResolvedValue({ data: null, error: { message: "not found" } });
    const { getCachedMp3 } = await import("@/lib/audio-cache");
    expect(await getCachedMp3("abc")).toBeNull();
  });

  it("uploads as audio/mpeg with upsert and never throws on error", async () => {
    upload.mockResolvedValue({ error: { message: "boom" } });
    const { putCachedMp3 } = await import("@/lib/audio-cache");
    await expect(putCachedMp3("abc", Buffer.from([1]))).resolves.toBeUndefined();
    expect(upload).toHaveBeenCalledWith(
      "abc.mp3",
      expect.anything(),
      expect.objectContaining({ contentType: "audio/mpeg", upsert: true })
    );
  });
});
