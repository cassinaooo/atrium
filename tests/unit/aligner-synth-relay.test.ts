import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock the IAM client so idClientFor() yields a token without real google-auth, and Sentry
// trace headers to a no-op. global fetch is stubbed per-test.
vi.mock("google-auth-library", () => ({
  GoogleAuth: class {
    async getIdTokenClient() {
      return { getRequestHeaders: async () => ({ Authorization: "Bearer test-token" }) };
    }
  },
}));
vi.mock("@sentry/nextjs", () => ({ getTraceData: () => ({}) }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { relaySynthFmp4 } from "@/lib/aligner-client";

const META = { audio_key: "k1", speech_text: "hello", sentence_offsets: [0], seg: 1, snippet_id: "s1" };

function streamingResponse(
  chunks: Uint8Array[],
  opts: { status?: number; errorAfter?: number } = {}
): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (opts.errorAfter !== undefined && i === opts.errorAfter) {
        controller.error(new Error("midstream synth failure"));
        return;
      }
      if (i < chunks.length) controller.enqueue(chunks[i++]);
      else controller.close();
    },
  });
  return new Response(body, { status: opts.status ?? 200 });
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = stream.getReader();
  const out: Uint8Array[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) out.push(value);
  }
  return Buffer.concat(out);
}

beforeEach(() => {
  process.env.ALIGNER_URL = "https://aligner.example.run.app";
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.ALIGNER_URL;
});

describe("relaySynthFmp4", () => {
  it("returns null (→ caller falls back) when ALIGNER_URL is unset", async () => {
    delete process.env.ALIGNER_URL;
    expect(await relaySynthFmp4(META)).toBeNull();
  });

  it("declines (null) on a non-2xx so the caller falls back to local synth", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 502 })));
    expect(await relaySynthFmp4(META)).toBeNull();
  });

  it("declines (null) when the request itself throws (aligner unreachable)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }));
    expect(await relaySynthFmp4(META)).toBeNull();
  });

  it("streams the fMP4 to the client and tees the FULL clip to onComplete on a clean end", async () => {
    const a = new Uint8Array([1, 2, 3, 4]);
    const b = new Uint8Array([5, 6, 7, 8]);
    vi.stubGlobal("fetch", vi.fn(async () => streamingResponse([a, b])));
    const onComplete = vi.fn<(audio: Buffer) => Promise<void>>(async () => {});

    const stream = await relaySynthFmp4(META, { onComplete });
    expect(stream).not.toBeNull();
    const got = await drain(stream!);

    expect(Array.from(got)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); // incremental bytes reassembled
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(Array.from(onComplete.mock.calls[0][0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); // full clip cached
  });

  it("aborts WITHOUT caching when synth fails mid-stream (no truncated clip)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => streamingResponse([new Uint8Array([1, 2])], { errorAfter: 1 })));
    const onComplete = vi.fn<(audio: Buffer) => Promise<void>>(async () => {});

    const stream = await relaySynthFmp4(META, { onComplete });
    expect(stream).not.toBeNull();
    await expect(drain(stream!)).rejects.toThrow(); // media error to the client
    expect(onComplete).not.toHaveBeenCalled(); // cache write skipped — no partial clip cached
  });

  it("POSTs JSON to /synth with the relay metadata", async () => {
    const fetchMock = vi.fn(async () => streamingResponse([new Uint8Array([1])]));
    vi.stubGlobal("fetch", fetchMock);

    const stream = await relaySynthFmp4(META);
    await drain(stream!);

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://aligner.example.run.app/synth");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toMatchObject({ audio_key: "k1", seg: 1, snippet_id: "s1" });
  });
});
