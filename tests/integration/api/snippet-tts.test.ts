import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ getSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
// The external Vertex call is mocked — CI never spends TTS tokens. The route's
// cache-miss path streams via streamSpeechMp3.
vi.mock("@/lib/tts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tts")>("@/lib/tts");
  return {
    ...actual,
    streamSpeechMp3: vi.fn(),
    synthesizeSpeech: vi.fn(),
  };
});
// Storage-backed cache mocked — no real Supabase in API tests. audioCacheKey
// stays real so cache-key behavior is exercised.
vi.mock("@/lib/audio-cache", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audio-cache")>("@/lib/audio-cache");
  return {
    ...actual,
    getCachedMp3: vi.fn(),
    putCachedMp3: vi.fn(),
  };
});

import { auth } from "@/auth";
import { logger } from "@/lib/logger";
import { getSnippet } from "@/lib/snippets-db";
import { streamSpeechMp3, synthesizeSpeech } from "@/lib/tts";
import { getCachedMp3, putCachedMp3 } from "@/lib/audio-cache";
import { GET } from "@/app/api/snippets/[id]/tts/route";

type OnComplete = (mp3: Buffer) => void | Promise<void>;

// Stand-in for the real streamSpeechMp3: a stream that emits `buf` and fires
// the route's onComplete(buf) (which writes the cache + logs), then closes.
function streamingMock(buf: Buffer) {
  return async (_text: string, opts?: { onComplete?: OnComplete }) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(buf));
        Promise.resolve(opts?.onComplete?.(buf)).finally(() => controller.close());
      },
    });
}

const MOCK_SESSION = { user: { id: "google-uid-abc" } };
const ID = "550e8400-e29b-41d4-a716-446655440000";

const MOCK_SNIPPET: Snippet = {
  id: ID,
  user_id: "user-uuid-123",
  title: "T",
  body_markdown: "# Heading\n\nSome **bold** body text.",
  speech_text: null,
  raw_html: null,
  source_url: null,
  position: 0,
  archival_status: "active",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

// A tiny MP3-shaped buffer the mocked synthesizer returns (frame-sync header).
const FAKE_MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00]);

const CTX = { params: Promise.resolve({ id: ID }) };
const ttsReq = () => new Request(`http://localhost:3000/api/snippets/${ID}/tts`);
const segReq = (n: number | string) => new Request(`http://localhost:3000/api/snippets/${ID}/tts?seg=${n}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(streamSpeechMp3).mockImplementation(streamingMock(FAKE_MP3) as never);
  vi.mocked(synthesizeSpeech).mockResolvedValue(FAKE_MP3);
  vi.mocked(getCachedMp3).mockResolvedValue(null); // default: cache miss
  vi.mocked(putCachedMp3).mockResolvedValue();
});

describe("GET /api/snippets/[id]/tts", () => {
  it("returns audio/mpeg bytes, cacheable in the browser (content-addressed URL)", async () => {
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mpeg");
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toContain("immutable");
    expect(cacheControl).toContain("private");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf[0]).toBe(0xff); // MP3 frame sync
    expect(buf.equals(FAKE_MP3)).toBe(true);
  });

  it("on a cache miss: streams from Gemini and tees the result into the cache", async () => {
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    await res.arrayBuffer(); // drain so onComplete (cache write) runs
    expect(streamSpeechMp3).toHaveBeenCalledTimes(1);
    expect(getCachedMp3).toHaveBeenCalledTimes(1);
    // Stored under the same key it looked up, with the streamed bytes.
    expect(putCachedMp3).toHaveBeenCalledTimes(1);
    const [putKey, putBuf] = vi.mocked(putCachedMp3).mock.calls[0];
    expect(putKey).toBe(vi.mocked(getCachedMp3).mock.calls[0][0]);
    expect(putBuf.equals(FAKE_MP3)).toBe(true);
  });

  it("on a cache hit: serves cached audio buffered, WITHOUT streaming or Gemini", async () => {
    const cached = Buffer.from([0xff, 0xfb, 0x11, 0x22, 0x33]);
    vi.mocked(getCachedMp3).mockResolvedValueOnce(cached);

    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    expect(streamSpeechMp3).not.toHaveBeenCalled();
    expect(putCachedMp3).not.toHaveBeenCalled();
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.equals(cached)).toBe(true);
  });

  it("logs a streaming timing breakdown on the snippet.tts line (miss)", async () => {
    const res = await GET(ttsReq(), CTX);
    await res.arrayBuffer(); // log is emitted from onComplete
    const call = vi.mocked(logger.info).mock.calls.find((c) => c[0] === "snippet.tts");
    expect(call).toBeTruthy();
    const fields = call![1] as Record<string, unknown>;
    expect(fields.streamed).toBe(true);
    expect(fields.cached).toBe(false);
    for (const k of ["ms_total", "ms_db", "ms_cache_get", "ms_token", "ms_ttfa", "ms_gen"]) {
      expect(typeof fields[k]).toBe("number");
    }
  });

  it("derives plain speakable text from markdown when no override is set", async () => {
    await GET(ttsReq(), CTX);
    expect(streamSpeechMp3).toHaveBeenCalledTimes(1);
    const spokenText = vi.mocked(streamSpeechMp3).mock.calls[0][0];
    expect(spokenText).toContain("Heading");
    expect(spokenText).toContain("bold");
    expect(spokenText).not.toContain("#");
    expect(spokenText).not.toContain("*");
  });

  it("speaks the saved speech_text override verbatim when present", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce({
      ...MOCK_SNIPPET,
      speech_text: "A hand-tuned spoken script.",
    } as never);
    await GET(ttsReq(), CTX);
    expect(streamSpeechMp3).toHaveBeenCalledWith(
      "A hand-tuned spoken script.",
      expect.anything()
    );
  });

  it("?seg=N speaks only that paragraph; out-of-range → 400", async () => {
    // MOCK_SNIPPET body has 2 segments: "Heading" and "Some bold body text."
    await GET(segReq(0), CTX);
    expect(vi.mocked(streamSpeechMp3).mock.calls[0][0]).toBe("Heading");

    vi.mocked(streamSpeechMp3).mockClear();
    await GET(segReq(1), CTX);
    expect(vi.mocked(streamSpeechMp3).mock.calls[0][0]).toContain("bold");

    const res = await GET(segReq(99), CTX);
    expect(res.status).toBe(400);
  });

  it("native client (?buffered=1) miss: synthesizes a buffered clip, no stream", async () => {
    const res = await GET(new Request(`http://localhost:3000/api/snippets/${ID}/tts?buffered=1`), CTX);
    expect(res.status).toBe(200);
    expect(streamSpeechMp3).not.toHaveBeenCalled();
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(res.headers.get("content-length")).toBe(String(FAKE_MP3.length));
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(putCachedMp3).toHaveBeenCalledTimes(1); // cached for next time
  });

  it("a Range request on a cache hit returns a 206 slice", async () => {
    const cached = Buffer.from([0xff, 0xfb, 0x11, 0x22, 0x33, 0x44]);
    vi.mocked(getCachedMp3).mockResolvedValueOnce(cached);
    const res = await GET(
      new Request(`http://localhost:3000/api/snippets/${ID}/tts`, { headers: { range: "bytes=0-1" } }),
      CTX
    );
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-1/6");
    expect(streamSpeechMp3).not.toHaveBeenCalled();
  });

  it("404 when the snippet is not found", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce(null as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(404);
    expect(streamSpeechMp3).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(401);
    expect(streamSpeechMp3).not.toHaveBeenCalled();
  });

  it("500 when auth/token resolution fails before streaming", async () => {
    vi.mocked(streamSpeechMp3).mockRejectedValueOnce(new Error("Could not load the default credentials"));
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(500);
  });
});
