import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserTtsModel: vi.fn().mockResolvedValue("gemini-2.5-pro-tts") }));
vi.mock("@/lib/subscription-access", () => ({ getUserSubscription: vi.fn().mockResolvedValue({ tier: "demo" }) }));
vi.mock("@/lib/snippets-db", () => ({ getSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
// External Vertex + WASM encode mocked — CI never spends TTS tokens or runs the
// encoder. The route's MSE miss path streams via streamSpeechFmp4; the
// native/buffered path uses synthesizeSpeech.
vi.mock("@/lib/tts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tts")>("@/lib/tts");
  return { ...actual, streamSpeechFmp4: vi.fn(), synthesizeSpeech: vi.fn() };
});
// Storage-backed cache mocked — no real Supabase in API tests. audioCacheKey
// stays real so cache-key behavior is exercised.
vi.mock("@/lib/audio-cache", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audio-cache")>("@/lib/audio-cache");
  return { ...actual, getCachedAudio: vi.fn(), putCachedAudio: vi.fn() };
});
// Eager-warm: the route fires a (mocked) align request after the audio lands.
// relaySynthFmp4 returns undefined here (the relay is exercised in snippet-tts-relay.test.ts),
// so the route falls through to the LOCAL synth path these tests assert — i.e. this file now
// covers the relay-declined fallback for the streaming per-paragraph case.
vi.mock("@/lib/aligner-client", () => ({
  requestAlign: vi.fn(),
  startAlignStream: vi.fn(),
  prewarmAligner: vi.fn(),
  relaySynthFmp4: vi.fn(),
}));
vi.mock("@/lib/alignment-flag", () => ({ isAlignmentEnabled: vi.fn() }));

import { auth } from "@/auth";
import { logger } from "@/lib/logger";
import { getSnippet } from "@/lib/snippets-db";
import { streamSpeechFmp4, synthesizeSpeech } from "@/lib/tts";
import { getCachedAudio, putCachedAudio } from "@/lib/audio-cache";
import { requestAlign, startAlignStream, prewarmAligner } from "@/lib/aligner-client";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { GET } from "@/app/api/snippets/[id]/tts/route";

type OnComplete = (audio: Buffer) => void | Promise<void>;

// Stand-in for streamSpeechFmp4: emits `buf`, fires onComplete(buf), closes.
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
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: ID,
  user_id: "user-uuid-123",
  title: "T",
  body_markdown: "# Heading\n\nSome **bold** body text.",
  speech_text: null,
  refined_markdown: null,
  refined_at: null,
  refine_prompt_version: null,
  raw_html: null,
  source_url: null,
  position: 0,
  collection_position: 0,
  archival_status: "active",
  origin: "user" as const,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

// Stand-in fragmented-MP4 bytes (an ftyp box would lead a real one).
const FAKE_AUDIO = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]);

const CTX = { params: Promise.resolve({ id: ID }) };
const ttsReq = () => new Request(`http://localhost:3000/api/snippets/${ID}/tts`);
const segReq = (n: number | string) => new Request(`http://localhost:3000/api/snippets/${ID}/tts?seg=${n}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(streamSpeechFmp4).mockImplementation(streamingMock(FAKE_AUDIO) as never);
  vi.mocked(synthesizeSpeech).mockResolvedValue(FAKE_AUDIO);
  vi.mocked(getCachedAudio).mockResolvedValue(null); // default: cache miss
  vi.mocked(putCachedAudio).mockResolvedValue();
  vi.mocked(requestAlign).mockResolvedValue(true);
  vi.mocked(startAlignStream).mockReturnValue({ onPcm: vi.fn(), end: vi.fn() });
  vi.mocked(isAlignmentEnabled).mockReturnValue(true);
});

describe("GET /api/snippets/[id]/tts", () => {
  it("returns audio/mp4 bytes, cacheable in the browser (content-addressed URL)", async () => {
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    const cacheControl = res.headers.get("cache-control") ?? "";
    expect(cacheControl).toContain("immutable");
    expect(cacheControl).toContain("private");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.equals(FAKE_AUDIO)).toBe(true);
  });

  it("on a cache miss (MSE): streams from Gemini and tees the result into the cache", async () => {
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    await res.arrayBuffer(); // drain so onComplete (cache write) runs
    expect(streamSpeechFmp4).toHaveBeenCalledTimes(1);
    expect(getCachedAudio).toHaveBeenCalledTimes(1);
    expect(putCachedAudio).toHaveBeenCalledTimes(1);
    const [putKey, putBuf] = vi.mocked(putCachedAudio).mock.calls[0];
    expect(putKey).toBe(vi.mocked(getCachedAudio).mock.calls[0][0]);
    expect(putBuf.equals(FAKE_AUDIO)).toBe(true);
  });

  it("on a cache hit: serves cached audio buffered (Range-aware), WITHOUT Gemini", async () => {
    const cached = Buffer.from([0, 0, 0, 1, 2, 3]);
    vi.mocked(getCachedAudio).mockResolvedValueOnce(cached);

    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
    expect(putCachedAudio).not.toHaveBeenCalled();
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf.equals(cached)).toBe(true);
  });

  it("advertises the clip's TRUE length via X-Audio-Duration (so seeks land right)", async () => {
    // Minimal fMP4: moof > traf > trun(sample_count=1200) → 1200*1024/24000 = 51.2s.
    const box = (type: string, payload: Buffer): Buffer => {
      const b = Buffer.alloc(8 + payload.length);
      b.writeUInt32BE(b.length, 0);
      b.write(type, 4, "latin1");
      payload.copy(b, 8);
      return b;
    };
    const trunPayload = Buffer.alloc(8); // version/flags(4) + sample_count(4)
    trunPayload.writeUInt32BE(1200, 4);
    const fmp4 = box("moof", box("traf", box("trun", trunPayload)));
    vi.mocked(getCachedAudio).mockResolvedValueOnce(fmp4);

    const res = await GET(ttsReq(), CTX);
    expect(res.headers.get("x-audio-duration")).toBe(((1200 * 1024) / 24000).toFixed(3)); // "51.200"
  });

  it("native client (?buffered=1) miss: synthesizes a buffered clip, no stream", async () => {
    const res = await GET(new Request(`http://localhost:3000/api/snippets/${ID}/tts?buffered=1`), CTX);
    expect(res.status).toBe(200);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    expect(res.headers.get("content-length")).toBe(String(FAKE_AUDIO.length));
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(putCachedAudio).toHaveBeenCalledTimes(1);
  });

  it("a Range request on a cache hit returns a 206 slice", async () => {
    const cached = Buffer.from([10, 11, 12, 13, 14, 15]);
    vi.mocked(getCachedAudio).mockResolvedValueOnce(cached);
    const res = await GET(
      new Request(`http://localhost:3000/api/snippets/${ID}/tts`, { headers: { range: "bytes=0-1" } }),
      CTX
    );
    expect(res.status).toBe(206);
    expect(res.headers.get("content-range")).toBe("bytes 0-1/6");
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
  });

  it("logs a streaming timing breakdown on the snippet.tts line (miss)", async () => {
    const res = await GET(ttsReq(), CTX);
    await res.arrayBuffer();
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
    expect(streamSpeechFmp4).toHaveBeenCalledTimes(1);
    const spokenText = vi.mocked(streamSpeechFmp4).mock.calls[0][0];
    expect(spokenText).toContain("Heading");
    expect(spokenText).toContain("bold");
    expect(spokenText).not.toContain("#");
    expect(spokenText).not.toContain("*");
  });

  it("speaks the saved speech_text override verbatim when present", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce({
      ...MOCK_SNIPPET,
      speech_text: "A hand-tuned spoken script.",
      refined_markdown: null,
      refined_at: null,
      refine_prompt_version: null,
    } as never);
    await GET(ttsReq(), CTX);
    expect(streamSpeechFmp4).toHaveBeenCalledWith("A hand-tuned spoken script.", expect.anything());
  });

  it("?seg=N speaks only that paragraph; out-of-range → 400", async () => {
    await GET(segReq(0), CTX);
    expect(vi.mocked(streamSpeechFmp4).mock.calls[0][0]).toBe("Heading");

    vi.mocked(streamSpeechFmp4).mockClear();
    await GET(segReq(1), CTX);
    expect(vi.mocked(streamSpeechFmp4).mock.calls[0][0]).toContain("bold");

    const res = await GET(segReq(99), CTX);
    expect(res.status).toBe(400);
  });

  it("tees PCM to the streaming aligner for a ?seg=N cold stream (Phase 2)", async () => {
    const res = await GET(segReq(1), CTX);
    await res.arrayBuffer(); // drain so onComplete (cache + tee end) runs

    // The cold MSE stream path opens the streaming tee (NOT the batch requestAlign).
    expect(startAlignStream).toHaveBeenCalledTimes(1);
    expect(prewarmAligner).toHaveBeenCalledTimes(1);
    expect(requestAlign).not.toHaveBeenCalled();
    const meta = vi.mocked(startAlignStream).mock.calls[0][0];
    expect(meta.seg).toBe(1);
    expect(meta.snippet_id).toBe(ID);
    // Teed off the SAME key the audio was cached under.
    expect(meta.audio_key).toBe(vi.mocked(putCachedAudio).mock.calls[0][0]);
    expect(meta.sentence_offsets[0]).toBe(0);

    // streamSpeechFmp4 received the PCM tap, and the tee was closed on completion.
    const streamOpts = vi.mocked(streamSpeechFmp4).mock.calls[0][1] as { onPcm?: unknown };
    expect(typeof streamOpts.onPcm).toBe("function");
    const handle = vi.mocked(startAlignStream).mock.results[0].value as { end: ReturnType<typeof vi.fn> };
    expect(handle.end).toHaveBeenCalledTimes(1);
  });

  it("does NOT warm alignment for a whole-snippet request (alignment is per-paragraph)", async () => {
    const res = await GET(ttsReq(), CTX);
    await res.arrayBuffer();
    expect(requestAlign).not.toHaveBeenCalled();
  });

  it("does NOT warm alignment when the feature is disabled", async () => {
    vi.mocked(isAlignmentEnabled).mockReturnValue(false);
    const res = await GET(segReq(1), CTX);
    await res.arrayBuffer();
    expect(requestAlign).not.toHaveBeenCalled();
  });

  it("resolves the ?voice SLOT to the model's voiceName (and defaults to the male voice)", async () => {
    const segVoiceReq = (n: number, v?: string) =>
      new Request(`http://localhost:3000/api/snippets/${ID}/tts?seg=${n}${v ? `&voice=${v}` : ""}`);

    // Female slot → the default model's (2.5-pro) female voiceName, Kore.
    await GET(segVoiceReq(1, "female"), CTX);
    expect((vi.mocked(streamSpeechFmp4).mock.calls[0][1] as { voice?: string }).voice).toBe("Kore");
    const koreKey = vi.mocked(getCachedAudio).mock.calls[0][0];

    // Absent ?voice → the default (male) slot → Iapetus, a DIFFERENT cache key for the same paragraph.
    vi.clearAllMocks();
    vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
    vi.mocked(streamSpeechFmp4).mockImplementation(streamingMock(FAKE_AUDIO) as never);
    vi.mocked(getCachedAudio).mockResolvedValue(null);
    vi.mocked(putCachedAudio).mockResolvedValue();
    vi.mocked(isAlignmentEnabled).mockReturnValue(true);
    vi.mocked(startAlignStream).mockReturnValue({ onPcm: vi.fn(), end: vi.fn() });

    await GET(segVoiceReq(1), CTX);
    expect((vi.mocked(streamSpeechFmp4).mock.calls[0][1] as { voice?: string }).voice).toBe("Iapetus");
    const charonKey = vi.mocked(getCachedAudio).mock.calls[0][0];
    expect(koreKey).not.toBe(charonKey); // voice is part of the content-addressed key
  });

  it("falls back to the default slot for an unknown ?voice (never synthesizes a bad voiceName)", async () => {
    await GET(new Request(`http://localhost:3000/api/snippets/${ID}/tts?seg=1&voice=Glow`), CTX);
    expect((vi.mocked(streamSpeechFmp4).mock.calls[0][1] as { voice?: string }).voice).toBe("Iapetus");
  });

  it("413s a whole-snippet request whose text exceeds the synthesis cap (cost/DoS guard)", async () => {
    // A multi-megabyte passage: body_markdown is uncapped at save, so without the
    // route cap this would drive an unbounded paid Gemini call per request.
    vi.mocked(getSnippet).mockResolvedValueOnce({
      ...MOCK_SNIPPET,
      body_markdown: "word ".repeat(20_000), // ~100k chars of spoken text
      speech_text: null,
      refined_markdown: null,
    } as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(413);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("still serves a per-paragraph ?seg request for an oversized snippet (only whole-snippet is capped)", async () => {
    vi.mocked(getSnippet).mockResolvedValue({
      ...MOCK_SNIPPET,
      body_markdown: "# Heading\n\n" + "word ".repeat(20_000),
      speech_text: null,
      refined_markdown: null,
    } as never);
    const res = await GET(segReq(0), CTX);
    expect(res.status).toBe(200);
  });

  it("404 when the snippet is not found", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce(null as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(404);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(401);
    expect(streamSpeechFmp4).not.toHaveBeenCalled();
  });

  it("500 when auth/token resolution fails before streaming", async () => {
    vi.mocked(streamSpeechFmp4).mockRejectedValueOnce(new Error("Could not load the default credentials"));
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(500);
  });
});
