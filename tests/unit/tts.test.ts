import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// markdownToSpeakableText lives in its own isomorphic module (no server-only
// deps) so the snippet editor can derive the spoken text client-side too.
import { markdownToSpeakableText } from "@/lib/speakable-text";
import { pcmToMp3, synthesizeSpeech, streamSpeechMp3, DEFAULT_VOICE, resetTtsAuthCache, type SynthMarks, type StreamMarks } from "@/lib/tts";
import { GoogleAuth } from "google-auth-library";

// google-auth-library is mocked so no real Google credentials are ever needed.
vi.mock("google-auth-library", () => ({ GoogleAuth: vi.fn() }));

describe("markdownToSpeakableText", () => {
  it("passes plain text through unchanged", () => {
    expect(markdownToSpeakableText("Hello world")).toBe("Hello world");
  });

  it("strips bold/italic markers but keeps the words", () => {
    const out = markdownToSpeakableText("This is **bold** and *italic*.");
    expect(out).toContain("bold");
    expect(out).toContain("italic");
    expect(out).not.toContain("*");
  });

  it("reads headings as plain text without the # markers", () => {
    const out = markdownToSpeakableText("# Title\n\nThe body.");
    expect(out).toContain("Title");
    expect(out).toContain("The body.");
    expect(out).not.toContain("#");
  });

  it("flattens lists to words with no bullet markers", () => {
    const out = markdownToSpeakableText("- one\n- two\n- three");
    expect(out).toContain("one");
    expect(out).toContain("two");
    expect(out).toContain("three");
    // no literal markdown bullets read aloud
    expect(out).not.toMatch(/^[-*]\s/m);
    expect(out).not.toContain("*");
  });

  it("speaks link text but not the URL", () => {
    const out = markdownToSpeakableText("See [Google](https://google.com) now.");
    expect(out).toContain("Google");
    expect(out).not.toContain("google.com");
    expect(out).not.toContain("](");
    expect(out).not.toContain("[");
  });

  it("strips inline code backticks", () => {
    const out = markdownToSpeakableText("Run `npm test` first.");
    expect(out).toContain("npm test");
    expect(out).not.toContain("`");
  });

  it("decodes HTML entities introduced by markdown rendering", () => {
    const out = markdownToSpeakableText("Tom & Jerry < Bob");
    expect(out).toContain("Tom & Jerry");
    expect(out).not.toContain("&amp;");
    expect(out).not.toContain("&lt;");
  });

  it("does not run adjacent block elements together", () => {
    const out = markdownToSpeakableText("# Heading\n\nParagraph text.");
    expect(out).not.toContain("HeadingParagraph");
  });

  it("returns a trimmed, non-empty string for real content", () => {
    const out = markdownToSpeakableText("  # Hi\n\nthere  ");
    expect(out.length).toBeGreaterThan(0);
    expect(out).toBe(out.trim());
  });
});

describe("pcmToMp3", () => {
  // 1 second of silence: 24000 samples × 2 bytes (s16le mono).
  const oneSecPcm = Buffer.alloc(24000 * 2);

  function isMp3FrameSync(buf: Buffer): boolean {
    // MPEG audio frame sync: 11 set bits — 0xFF followed by 0xE0-mask bits.
    return buf.length > 1 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0;
  }

  it("encodes PCM to a non-empty MP3 with a valid frame-sync header", () => {
    const mp3 = pcmToMp3(oneSecPcm);
    expect(mp3.length).toBeGreaterThan(0);
    expect(isMp3FrameSync(mp3)).toBe(true);
  });

  it("compresses — the MP3 is far smaller than the source PCM", () => {
    const mp3 = pcmToMp3(oneSecPcm);
    expect(mp3.length).toBeLessThan(oneSecPcm.length);
  });

  it("handles odd-length input without throwing (alignment guard)", () => {
    expect(() => pcmToMp3(Buffer.alloc(2401))).not.toThrow();
  });
});

describe("synthesizeSpeech", () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    resetTtsAuthCache(); // the module memoizes GoogleAuth — start each case clean
    // GoogleAuth -> client.getAccessToken() => a fake bearer token.
    // Regular function (not an arrow) so tts.ts can `new GoogleAuth()`.
    vi.mocked(GoogleAuth).mockImplementation(function () {
      return {
        getClient: vi.fn().mockResolvedValue({
          getAccessToken: vi.fn().mockResolvedValue({ token: "fake-token" }),
        }),
        getProjectId: vi.fn().mockResolvedValue("reader-app-496702"),
      } as unknown as GoogleAuth;
    });
  });

  // Helper: a fetch mock that returns valid TTS audio (silent PCM). A FRESH
  // Response per call — a single Response's body can only be read once.
  function audioFetchMock() {
    const fakePcm = Buffer.alloc(4800 * 2);
    const body = JSON.stringify({
      candidates: [
        { content: { parts: [{ inlineData: { mimeType: "audio/l16;rate=24000", data: fakePcm.toString("base64") } }] } },
      ],
    });
    return vi.fn().mockImplementation(async () =>
      new Response(body, { status: 200, headers: { "Content-Type": "application/json" } })
    );
  }

  afterEach(() => {
    global.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("POSTs to the Vertex TTS endpoint and returns the audio as MP3", async () => {
    vi.stubEnv(
      "GOOGLE_APPLICATION_CREDENTIALS_JSON",
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "reader-app-496702" })
    );

    // 0.2s of silent PCM — enough to produce at least one MP3 frame.
    const fakePcm = Buffer.alloc(4800 * 2);
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ inlineData: { mimeType: "audio/l16;rate=24000", data: fakePcm.toString("base64") } }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    global.fetch = fetchMock as unknown as typeof fetch;

    const mp3 = await synthesizeSpeech("Hello there", { voice: "Charon" });

    // It hit the Vertex generateContent endpoint for the TTS model.
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("aiplatform.googleapis.com");
    expect(String(url)).toContain("gemini-3.1-flash-tts-preview");
    expect(String(url)).toContain(":generateContent");

    const body = JSON.parse((init as RequestInit).body as string);
    expect(body.generationConfig.responseModalities).toContain("AUDIO");
    expect(body.generationConfig.speechConfig.voiceConfig.prebuiltVoiceConfig.voiceName).toBe("Charon");
    expect(JSON.stringify(body.contents)).toContain("Hello there");

    // Authorization header carried the minted token.
    expect((init as RequestInit).headers).toMatchObject({
      Authorization: "Bearer fake-token",
    });

    // Output is MP3 (frame-sync header), the encoded form of the returned PCM.
    expect(mp3.length).toBeGreaterThan(0);
    expect(mp3[0]).toBe(0xff);
    expect(mp3[1] & 0xe0).toBe(0xe0);
  });

  it("throws when Vertex returns a non-OK status", async () => {
    vi.stubEnv(
      "GOOGLE_APPLICATION_CREDENTIALS_JSON",
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "p" })
    );
    global.fetch = vi.fn().mockResolvedValue(
      new Response("nope", { status: 429, statusText: "Too Many Requests" })
    ) as unknown as typeof fetch;

    await expect(synthesizeSpeech("hi")).rejects.toThrow();
  });

  it("reuses one memoized GoogleAuth across calls (hot token)", async () => {
    vi.stubEnv(
      "GOOGLE_APPLICATION_CREDENTIALS_JSON",
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "reader-app-496702" })
    );
    global.fetch = audioFetchMock() as unknown as typeof fetch;

    await synthesizeSpeech("first");
    await synthesizeSpeech("second");

    // Constructed once, not per call — so the cached client's token is reused.
    expect(vi.mocked(GoogleAuth)).toHaveBeenCalledTimes(1);
  });

  it("fills the timing marks (token / vertex / encode)", async () => {
    vi.stubEnv(
      "GOOGLE_APPLICATION_CREDENTIALS_JSON",
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "reader-app-496702" })
    );
    global.fetch = audioFetchMock() as unknown as typeof fetch;

    const marks: SynthMarks = {};
    await synthesizeSpeech("hello", { marks });
    expect(typeof marks.tokenMs).toBe("number");
    expect(typeof marks.vertexMs).toBe("number");
    expect(typeof marks.encodeMs).toBe("number");
    expect(marks.encodeMs).toBeGreaterThanOrEqual(0);
  });
});

describe("streamSpeechMp3", () => {
  const realFetch = global.fetch;

  beforeEach(() => {
    resetTtsAuthCache();
    vi.mocked(GoogleAuth).mockImplementation(function () {
      return {
        getClient: vi.fn().mockResolvedValue({
          getAccessToken: vi.fn().mockResolvedValue({ token: "fake-token" }),
        }),
        getProjectId: vi.fn().mockResolvedValue("reader-app-496702"),
      } as unknown as GoogleAuth;
    });
    vi.stubEnv(
      "GOOGLE_APPLICATION_CREDENTIALS_JSON",
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "reader-app-496702" })
    );
  });

  afterEach(() => {
    global.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  // A streamGenerateContent SSE Response carrying the given PCM chunks.
  function sseResponse(pcmChunks: Buffer[]) {
    const sse = pcmChunks
      .map(
        (c) =>
          `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "audio/l16;rate=24000", data: c.toString("base64") } }] } }] })}\n\n`
      )
      .join("");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    });
    return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }

  it("streams MP3 frames and hands the full buffer to onComplete", async () => {
    global.fetch = vi
      .fn()
      .mockResolvedValue(sseResponse([Buffer.alloc(1920), Buffer.alloc(1920)])) as unknown as typeof fetch;

    let full: Buffer | undefined;
    const marks: StreamMarks = {};
    const stream = await streamSpeechMp3("hello", { marks, onComplete: (mp3) => { full = mp3; } });

    const reader = stream.getReader();
    const out: Buffer[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out.push(Buffer.from(value));
    }
    const streamed = Buffer.concat(out);

    expect(streamed.length).toBeGreaterThan(0);
    expect(streamed[0]).toBe(0xff); // MP3 frame sync
    expect(streamed[1] & 0xe0).toBe(0xe0);
    expect(full?.equals(streamed)).toBe(true); // onComplete saw exactly the streamed bytes
    expect(typeof marks.ttfaMs).toBe("number");
    expect(typeof marks.totalMs).toBe("number");
  });

  it("rejects up front (no stream) when the token can't be minted", async () => {
    resetTtsAuthCache();
    vi.mocked(GoogleAuth).mockImplementation(function () {
      return {
        getClient: vi.fn().mockResolvedValue({
          getAccessToken: vi.fn().mockResolvedValue({ token: null }),
        }),
        getProjectId: vi.fn().mockResolvedValue("p"),
      } as unknown as GoogleAuth;
    });
    await expect(streamSpeechMp3("hi")).rejects.toThrow();
  });
});

describe("DEFAULT_VOICE", () => {
  // "Glow" (the user's first choice) 500s on the Vertex endpoint; "Orion" is
  // the confirmed-working fallback the user asked for.
  it("is Orion", () => {
    expect(DEFAULT_VOICE).toBe("Orion");
  });
});
