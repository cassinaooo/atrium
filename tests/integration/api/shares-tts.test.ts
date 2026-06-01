import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Share } from "@/lib/shares-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/shares-db", () => ({ getShareForRecipient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/tts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tts")>("@/lib/tts");
  return { ...actual, streamSpeechMp3: vi.fn(), synthesizeSpeech: vi.fn() };
});
vi.mock("@/lib/audio-cache", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audio-cache")>("@/lib/audio-cache");
  return { ...actual, getCachedMp3: vi.fn(), putCachedMp3: vi.fn() };
});

import { auth } from "@/auth";
import { getShareForRecipient } from "@/lib/shares-db";
import { streamSpeechMp3, synthesizeSpeech } from "@/lib/tts";
import { getCachedMp3, putCachedMp3 } from "@/lib/audio-cache";
import { GET } from "@/app/api/shares/[id]/tts/route";

type OnComplete = (mp3: Buffer) => void | Promise<void>;
function streamingMock(buf: Buffer) {
  return async (_t: string, opts?: { onComplete?: OnComplete }) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(buf));
        Promise.resolve(opts?.onComplete?.(buf)).finally(() => controller.close());
      },
    });
}

const ID = "share-1";
const SESSION = { user: { id: "google-uid-abc" } };
const FAKE_MP3 = Buffer.from([0xff, 0xfb, 0x90, 0x00]);

const SNIPPET_SHARE: Share = {
  id: ID,
  sender_user_id: "s1",
  sender_name: "Alice",
  recipient_email: "test@test.com",
  recipient_user_id: "u1",
  item_type: "snippet",
  payload: { title: "T", body_markdown: "Hello **world**", speech_text: null, raw_html: null, source_url: null },
  status: "received",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const CTX = { params: Promise.resolve({ id: ID }) };
const req = () => new Request(`http://localhost:3000/api/shares/${ID}/tts`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(SESSION as never);
  vi.mocked(getShareForRecipient).mockResolvedValue(SNIPPET_SHARE);
  vi.mocked(streamSpeechMp3).mockImplementation(streamingMock(FAKE_MP3) as never);
  vi.mocked(synthesizeSpeech).mockResolvedValue(FAKE_MP3);
  vi.mocked(getCachedMp3).mockResolvedValue(null);
  vi.mocked(putCachedMp3).mockResolvedValue();
});

describe("GET /api/shares/[id]/tts", () => {
  it("serves cached audio buffered without calling Gemini (cache hit)", async () => {
    const cached = Buffer.from([0xff, 0xfb, 0x11, 0x22]);
    vi.mocked(getCachedMp3).mockResolvedValueOnce(cached);
    const res = await GET(req(), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mpeg");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(streamSpeechMp3).not.toHaveBeenCalled();
    expect(Buffer.from(await res.arrayBuffer()).equals(cached)).toBe(true);
  });

  it("streams + caches on a miss, reading the payload's spoken text", async () => {
    const res = await GET(req(), CTX);
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    const spoken = vi.mocked(streamSpeechMp3).mock.calls[0][0];
    expect(spoken).toContain("Hello");
    expect(spoken).not.toContain("*");
    expect(putCachedMp3).toHaveBeenCalledTimes(1);
  });

  it("native client (?buffered=1) miss: synthesizes buffered audio, iOS-playable", async () => {
    const res = await GET(new Request(`http://localhost:3000/api/shares/${ID}/tts?buffered=1`), CTX);
    expect(res.status).toBe(200);
    expect(streamSpeechMp3).not.toHaveBeenCalled();
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(res.headers.get("content-length")).toBe(String(FAKE_MP3.length));
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(putCachedMp3).toHaveBeenCalledTimes(1);
  });

  it("a Range request on a cache hit returns 206", async () => {
    const cached = Buffer.from([0xff, 0xfb, 0x11, 0x22, 0x33, 0x44]);
    vi.mocked(getCachedMp3).mockResolvedValueOnce(cached);
    const res = await GET(
      new Request(`http://localhost:3000/api/shares/${ID}/tts`, { headers: { range: "bytes=2-3" } }),
      CTX
    );
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 2-3/6");
  });

  it("404 when the share isn't addressed to this user", async () => {
    vi.mocked(getShareForRecipient).mockResolvedValueOnce(null);
    const res = await GET(req(), CTX);
    expect(res.status).toBe(404);
    expect(streamSpeechMp3).not.toHaveBeenCalled();
  });

  it("404 for a link share (no audio)", async () => {
    vi.mocked(getShareForRecipient).mockResolvedValueOnce({
      ...SNIPPET_SHARE,
      item_type: "link",
      payload: { title: "L", url: "https://x.com", cover_url: null, excerpt: null, content_html: null },
    } as never);
    const res = await GET(req(), CTX);
    expect(res.status).toBe(404);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(req(), CTX);
    expect(res.status).toBe(401);
  });
});
