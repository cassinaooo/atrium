import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Share } from "@/lib/shares-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserTtsModel: vi.fn().mockResolvedValue("gemini-2.5-pro-tts") }));
vi.mock("@/lib/shares-db", () => ({ getShareForRecipient: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/tts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tts")>("@/lib/tts");
  return { ...actual, streamSpeechFmp4: vi.fn(), synthesizeSpeech: vi.fn() };
});
vi.mock("@/lib/audio-cache", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audio-cache")>("@/lib/audio-cache");
  return { ...actual, getCachedAudio: vi.fn(), putCachedAudio: vi.fn() };
});

import { auth } from "@/auth";
import { getShareForRecipient } from "@/lib/shares-db";
import { streamSpeechFmp4, synthesizeSpeech } from "@/lib/tts";
import { getCachedAudio, putCachedAudio } from "@/lib/audio-cache";
import { GET } from "@/app/api/shares/[id]/tts/route";

type OnComplete = (audio: Buffer) => void | Promise<void>;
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
const FAKE_AUDIO = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);

const SNIPPET_SHARE: Share = {
  id: ID,
  sender_user_id: "s1",
  sender_name: "Alice",
  recipient_email: "test@test.com",
  recipient_user_id: "u1",
  item_type: "snippet",
  payload: { title: "T", body_markdown: "Hello **world**", speech_text: null, refined_markdown: null, refine_prompt_version: null, raw_html: null, source_url: null },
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
  vi.mocked(streamSpeechFmp4).mockImplementation(streamingMock(FAKE_AUDIO) as never);
  vi.mocked(synthesizeSpeech).mockResolvedValue(FAKE_AUDIO);
  vi.mocked(getCachedAudio).mockResolvedValue(null);
  vi.mocked(putCachedAudio).mockResolvedValue();
});

describe("GET /api/shares/[id]/tts", () => {
  it("serves cached audio buffered without calling Gemini (cache hit)", async () => {
    const cached = Buffer.from([0xff, 0xfb, 0x11, 0x22]);
    vi.mocked(getCachedAudio).mockResolvedValueOnce(cached);
    const res = await GET(req(), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(res.headers.get("cache-control")).toContain("immutable");
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
    expect(Buffer.from(await res.arrayBuffer()).equals(cached)).toBe(true);
  });

  it("streams + caches on a miss, reading the payload's spoken text", async () => {
    const res = await GET(req(), CTX);
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    const spoken = vi.mocked(streamSpeechFmp4).mock.calls[0][0];
    expect(spoken).toContain("Hello");
    expect(spoken).not.toContain("*");
    expect(putCachedAudio).toHaveBeenCalledTimes(1);
  });

  it("speaks the SENDER'S REFINED text when the payload carries one (cache hit with sender)", async () => {
    vi.mocked(getShareForRecipient).mockResolvedValueOnce({
      ...SNIPPET_SHARE,
      payload: {
        ...SNIPPET_SHARE.payload,
        refined_markdown: "Title: T\n\nHello world refined",
        refine_prompt_version: "v3",
      },
    });
    const res = await GET(req(), CTX);
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    // The spoken text derives from the refined markdown (reading-markdown.ts),
    // so the cache key matches the sender's refined audio.
    const spoken = vi.mocked(streamSpeechFmp4).mock.calls[0][0];
    expect(spoken).toContain("Hello world refined");
    expect(spoken).toContain("Title: T");
  });

  it("synthesizes buffered (iOS/Range) on a miss via synthesizeSpeech, then caches", async () => {
    const res = await GET(new Request(`http://localhost:3000/api/shares/${ID}/tts?buffered=1`), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    // Buffered path uses the whole-clip synth, NOT the chunked stream.
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
    expect(putCachedAudio).toHaveBeenCalledTimes(1);
  });

  it("400 when the snippet has no spoken text", async () => {
    vi.mocked(getShareForRecipient).mockResolvedValueOnce({
      ...SNIPPET_SHARE,
      payload: { title: "Empty", body_markdown: "", speech_text: null, refined_markdown: null, refine_prompt_version: null, raw_html: null, source_url: null },
    });
    const res = await GET(req(), CTX);
    expect(res.status).toBe(400);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("404 when the share isn't addressed to this user", async () => {
    vi.mocked(getShareForRecipient).mockResolvedValueOnce(null);
    const res = await GET(req(), CTX);
    expect(res.status).toBe(404);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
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
