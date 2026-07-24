import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

// PR3: the co-located synth relay path of the TTS route. For a per-paragraph streaming cache
// miss, the route relays the aligner /synth (relaySynthFmp4) instead of synthesizing locally;
// on a decline (no ALIGNER_URL / non-2xx / connect fail → null) it falls back to
// streamSpeechFmp4. No feature flag: the relay engages wherever the aligner is reachable.
// This file mocks the relay; snippet-tts.test.ts covers the relay-declined local path.
vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserTtsModel: vi.fn().mockResolvedValue("gemini-2.5-pro-tts") }));
vi.mock("@/lib/subscription-access", () => ({ getUserSubscription: vi.fn().mockResolvedValue({ tier: "demo" }) }));
vi.mock("@/lib/snippets-db", () => ({ getSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock("@/lib/tts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tts")>("@/lib/tts");
  return { ...actual, streamSpeechFmp4: vi.fn(), synthesizeSpeech: vi.fn() };
});
vi.mock("@/lib/audio-cache", async () => {
  const actual = await vi.importActual<typeof import("@/lib/audio-cache")>("@/lib/audio-cache");
  return { ...actual, getCachedAudio: vi.fn(), putCachedAudio: vi.fn() };
});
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
import { streamSpeechFmp4 } from "@/lib/tts";
import { getCachedAudio, putCachedAudio } from "@/lib/audio-cache";
import { relaySynthFmp4, startAlignStream } from "@/lib/aligner-client";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { GET } from "@/app/api/snippets/[id]/tts/route";

type OnComplete = (audio: Buffer) => void | Promise<void>;

const MOCK_SESSION = { user: { id: "google-uid-abc" } };
const ID = "550e8400-e29b-41d4-a716-446655440000";
const RELAY_AUDIO = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]); // ftyp-ish
const LOCAL_AUDIO = Buffer.from([9, 9, 9, 9]);

const MOCK_SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: ID, user_id: "u", title: "T",
  body_markdown: "# Heading\n\nSome **bold** body text.",
  speech_text: null, refined_markdown: null, refined_at: null, refine_prompt_version: null,
  raw_html: null, source_url: null, position: 0, collection_position: 0,
  origin: "user" as const,
  archival_status: "active", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};

const CTX = { params: Promise.resolve({ id: ID }) };
const segReq = (n: number) => new Request(`http://localhost:3000/api/snippets/${ID}/tts?seg=${n}`);
const wholeReq = () => new Request(`http://localhost:3000/api/snippets/${ID}/tts`);

// relaySynthFmp4 stand-in: emits RELAY_AUDIO, fires onComplete(full), closes.
function relayMock(buf: Buffer) {
  return async (_meta: unknown, opts?: { onComplete?: OnComplete }) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(buf));
        Promise.resolve(opts?.onComplete?.(buf)).finally(() => controller.close());
      },
    });
}
function localStreamMock(buf: Buffer) {
  return async (_text: string, opts?: { onComplete?: OnComplete }) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(buf));
        Promise.resolve(opts?.onComplete?.(buf)).finally(() => controller.close());
      },
    });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(getCachedAudio).mockResolvedValue(null); // cache miss
  vi.mocked(putCachedAudio).mockResolvedValue();
  vi.mocked(streamSpeechFmp4).mockImplementation(localStreamMock(LOCAL_AUDIO) as never);
  vi.mocked(startAlignStream).mockReturnValue({ onPcm: vi.fn(), end: vi.fn() });
  vi.mocked(isAlignmentEnabled).mockReturnValue(true);
  vi.mocked(relaySynthFmp4).mockImplementation(relayMock(RELAY_AUDIO) as never);
});

describe("GET /api/snippets/[id]/tts — co-located synth relay", () => {
  it("relays /synth for a per-paragraph miss and does NOT synth locally", async () => {
    const res = await GET(segReq(1), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    const body = Buffer.from(await res.arrayBuffer());
    expect(body.equals(RELAY_AUDIO)).toBe(true);

    expect(relaySynthFmp4).toHaveBeenCalledTimes(1);
    expect(streamSpeechFmp4).not.toHaveBeenCalled(); // no local synth, no double tee
    expect(startAlignStream).not.toHaveBeenCalled(); // the aligner aligns internally
  });

  it("passes the right metadata + caches the relayed clip under the clip key", async () => {
    const res = await GET(segReq(1), CTX);
    await res.arrayBuffer(); // drain so onComplete (cache write) runs

    const meta = vi.mocked(relaySynthFmp4).mock.calls[0][0];
    expect(meta.seg).toBe(1);
    expect(meta.snippet_id).toBe(ID);
    expect(meta.speech_text).toContain("bold");
    expect(meta.sentence_offsets[0]).toBe(0);
    expect(meta.voice).toBeTruthy();
    expect(meta.model).toBeTruthy();

    // Vercel owns the cache write; it lands under the SAME key the relay synthesized.
    expect(putCachedAudio).toHaveBeenCalledTimes(1);
    const [putKey, putBuf] = vi.mocked(putCachedAudio).mock.calls[0];
    expect(putKey).toBe(meta.audio_key);
    expect(putBuf.equals(RELAY_AUDIO)).toBe(true);
  });

  it("falls back to local synth when the relay declines (returns null)", async () => {
    vi.mocked(relaySynthFmp4).mockResolvedValueOnce(null);
    const res = await GET(segReq(1), CTX);
    expect(res.status).toBe(200);
    const body = Buffer.from(await res.arrayBuffer());

    expect(relaySynthFmp4).toHaveBeenCalledTimes(1);
    expect(streamSpeechFmp4).toHaveBeenCalledTimes(1); // fell through to local synth
    expect(body.equals(LOCAL_AUDIO)).toBe(true);
    const fellBack = vi.mocked(logger.info).mock.calls.some((c) => c[0] === "snippet.tts_relay_fallback");
    expect(fellBack).toBe(true);
  });

  it("does NOT relay a whole-snippet request (relay is per-paragraph)", async () => {
    const res = await GET(wholeReq(), CTX);
    await res.arrayBuffer();
    expect(relaySynthFmp4).not.toHaveBeenCalled();
    expect(streamSpeechFmp4).toHaveBeenCalledTimes(1); // local path
  });
});
