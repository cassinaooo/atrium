import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserTtsModel: vi.fn().mockResolvedValue("gemini-2.5-pro-tts") }));
vi.mock("@/lib/tts", () => ({
  synthesizeSpeech: vi.fn(),
  streamSpeechFmp4: vi.fn(),
  DEFAULT_VOICE: "Orion",
  TTS_MODEL: "test-tts-model",
}));
vi.mock("@/lib/audio-cache", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/lib/audio-cache")>();
  return {
    audioCacheKey: orig.audioCacheKey, // real hashing — the contract under test
    getCachedAudio: vi.fn(),
    putCachedAudio: vi.fn(),
  };
});
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/subscription-access", () => ({ getUserSubscription: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { synthesizeSpeech, streamSpeechFmp4 } from "@/lib/tts";
import { audioCacheKey, getCachedAudio, putCachedAudio } from "@/lib/audio-cache";
import { rateLimit } from "@/lib/rate-limit";
import { getUserSubscription } from "@/lib/subscription-access";
import { POST, GET } from "@/app/api/tts/preview/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "t@t.com" } };
const CTX = { params: Promise.resolve({}) };
const AUDIO = Buffer.from("fake-fmp4-audio");

function post(body: unknown): Request {
  return new Request("http://localhost:3000/api/tts/preview", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

function get(v: string): Request {
  return new Request(`http://localhost:3000/api/tts/preview?v=${v}`);
}

// The refine live-playback path: the audio engine POSTs the spoken text and expects
// the fMP4 AUDIO back (synth-on-miss), not a JSON key.
function poststream(body: unknown): Request {
  return new Request("http://localhost:3000/api/tts/preview?stream=1", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(rateLimit).mockReturnValue(true);
  vi.mocked(getCachedAudio).mockResolvedValue(null);
  vi.mocked(synthesizeSpeech).mockResolvedValue(AUDIO);
  // Default: a paying tier (audio allowed). The free-tier gate is asserted below.
  vi.mocked(getUserSubscription).mockResolvedValue({ tier: "full" } as never);
});

describe("POST /api/tts/preview", () => {
  it("401s without a session", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await POST(post({ text: "Hi" }), CTX)).status).toBe(401);
  });

  it("400s on empty text and 413s on oversized text", async () => {
    expect((await POST(post({ text: "  " }), CTX)).status).toBe(400);
    expect((await POST(post({ text: "x".repeat(9000) }), CTX)).status).toBe(413);
  });

  it("403s a free-tier user (regression: preview must not bypass the no-TTS boundary)", async () => {
    vi.mocked(getUserSubscription).mockResolvedValue({ tier: "free", freeReason: "demo-expired" } as never);
    const res = await POST(post({ text: "Hello" }), CTX);
    expect(res.status).toBe(403);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("synthesizes, caches and returns the content hash — the SAME key the snippet TTS route derives", async () => {
    const res = await POST(post({ text: "Section: Hello" }), CTX);
    expect(res.status).toBe(200);
    const { v } = await res.json();
    // Identical derivation => preview playback pre-warms the post-accept cache.
    expect(v).toBe(audioCacheKey("Section: Hello", "Iapetus", "gemini-2.5-pro-tts"));
    expect(synthesizeSpeech).toHaveBeenCalledWith("Section: Hello", { voice: "Iapetus", model: "gemini-2.5-pro-tts" });
    expect(putCachedAudio).toHaveBeenCalledWith(v, AUDIO);
  });

  it("serves a cache hit without synthesizing or burning rate limit", async () => {
    vi.mocked(getCachedAudio).mockResolvedValue(AUDIO);
    const res = await POST(post({ text: "Section: Hello" }), CTX);
    expect(res.status).toBe(200);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("429s when the per-user synthesis rate limit trips", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    expect((await POST(post({ text: "Hello" }), CTX)).status).toBe(429);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("502s when synthesis fails", async () => {
    vi.mocked(synthesizeSpeech).mockRejectedValue(new Error("vertex down"));
    expect((await POST(post({ text: "Hello" }), CTX)).status).toBe(502);
  });
});

describe("POST /api/tts/preview?stream=1 (refine live playback)", () => {
  it("serves the AUDIO directly on a cache hit (no JSON, no synth)", async () => {
    vi.mocked(getCachedAudio).mockResolvedValue(AUDIO);
    const res = await POST(poststream({ text: "Section: Hello" }), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    expect(synthesizeSpeech).not.toHaveBeenCalled();
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
  });

  it("streams synth-on-miss and caches the complete buffer under the shared key", async () => {
    vi.mocked(getCachedAudio).mockResolvedValue(null);
    vi.mocked(streamSpeechFmp4).mockImplementation(async (_text, opts) => {
      await opts?.onComplete?.(AUDIO);
      return AUDIO as unknown as ReadableStream<Uint8Array>;
    });
    const res = await POST(poststream({ text: "Section: Hello" }), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    expect(streamSpeechFmp4).toHaveBeenCalledWith("Section: Hello", expect.objectContaining({ voice: "Iapetus", model: "gemini-2.5-pro-tts" }));
    // Same content-addressed key the snippet TTS route + post-promote queue use.
    expect(putCachedAudio).toHaveBeenCalledWith(
      audioCacheKey("Section: Hello", "Iapetus", "gemini-2.5-pro-tts"),
      AUDIO
    );
  });
});

describe("GET /api/tts/preview", () => {
  const HASH = "a".repeat(64);

  it("401s without a session and 400s on a malformed token", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await GET(get(HASH), CTX)).status).toBe(401);
    vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
    expect((await GET(get("nope"), CTX)).status).toBe(400);
  });

  it("403s a free-tier user replaying a cached clip (regression)", async () => {
    vi.mocked(getUserSubscription).mockResolvedValue({ tier: "free", freeReason: "trial-ended" } as never);
    vi.mocked(getCachedAudio).mockResolvedValue(AUDIO);
    expect((await GET(get(HASH), CTX)).status).toBe(403);
  });

  it("serves cached audio; 404s on a miss (GET never synthesizes)", async () => {
    vi.mocked(getCachedAudio).mockResolvedValue(AUDIO);
    const hit = await GET(get(HASH), CTX);
    expect(hit.status).toBe(200);
    expect(hit.headers.get("content-type")).toContain("audio/mp4");

    vi.mocked(getCachedAudio).mockResolvedValue(null);
    expect((await GET(get(HASH), CTX)).status).toBe(404);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });
});
