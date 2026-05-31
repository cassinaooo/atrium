import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// markdownToSpeakableText lives in its own isomorphic module (no server-only
// deps) so the snippet editor can derive the spoken text client-side too.
import { markdownToSpeakableText } from "@/lib/speakable-text";
import { pcmToWav, synthesizeSpeech, DEFAULT_VOICE } from "@/lib/tts";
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

describe("pcmToWav", () => {
  const pcm = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]); // 8 bytes of fake PCM

  it("prepends a 44-byte WAV header", () => {
    const wav = pcmToWav(pcm);
    expect(wav.length).toBe(pcm.length + 44);
  });

  it("writes the RIFF/WAVE/fmt/data chunk markers", () => {
    const wav = pcmToWav(pcm);
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.toString("ascii", 8, 12)).toBe("WAVE");
    expect(wav.toString("ascii", 12, 16)).toBe("fmt ");
    expect(wav.toString("ascii", 36, 40)).toBe("data");
  });

  it("encodes 24kHz / mono / 16-bit PCM by default", () => {
    const wav = pcmToWav(pcm);
    expect(wav.readUInt16LE(20)).toBe(1); // PCM format
    expect(wav.readUInt16LE(22)).toBe(1); // channels
    expect(wav.readUInt32LE(24)).toBe(24000); // sample rate
    expect(wav.readUInt16LE(34)).toBe(16); // bits per sample
  });

  it("records the correct RIFF and data chunk sizes", () => {
    const wav = pcmToWav(pcm);
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.length); // RIFF size
    expect(wav.readUInt32LE(40)).toBe(pcm.length); // data size
  });

  it("preserves the PCM payload after the header", () => {
    const wav = pcmToWav(pcm);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });
});

describe("synthesizeSpeech", () => {
  const realFetch = global.fetch;

  beforeEach(() => {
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

  afterEach(() => {
    global.fetch = realFetch;
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it("POSTs to the Vertex TTS endpoint and wraps the returned PCM as WAV", async () => {
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_KEY", Buffer.from(
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "reader-app-496702" })
    ).toString("base64"));

    const fakePcm = Buffer.from([10, 20, 30, 40]);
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

    const wav = await synthesizeSpeech("Hello there", { voice: "Charon" });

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

    // Output is a valid WAV wrapping the returned PCM.
    expect(wav.toString("ascii", 0, 4)).toBe("RIFF");
    expect(wav.subarray(44).equals(fakePcm)).toBe(true);
  });

  it("throws when Vertex returns a non-OK status", async () => {
    vi.stubEnv("GOOGLE_SERVICE_ACCOUNT_KEY", Buffer.from(
      JSON.stringify({ client_email: "x@y.iam", private_key: "k", project_id: "p" })
    ).toString("base64"));
    global.fetch = vi.fn().mockResolvedValue(
      new Response("nope", { status: 429, statusText: "Too Many Requests" })
    ) as unknown as typeof fetch;

    await expect(synthesizeSpeech("hi")).rejects.toThrow();
  });
});

describe("DEFAULT_VOICE", () => {
  // "Glow" (the user's first choice) 500s on the Vertex endpoint; "Orion" is
  // the confirmed-working fallback the user asked for.
  it("is Orion", () => {
    expect(DEFAULT_VOICE).toBe("Orion");
  });
});
