import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { refineMarkdown, resetRefineAuthCache } from "@/lib/refine";
import { REFINE_PROMPT_VERSION } from "@/lib/refine-prompt";
import { GoogleAuth } from "google-auth-library";

// google-auth-library is mocked so no real Google credentials are needed
// (same pattern as tts.test.ts — both share the vertex auth seam).
vi.mock("google-auth-library", () => ({ GoogleAuth: vi.fn() }));

function mockAuth() {
  // A regular function (not an arrow) so `new GoogleAuth(...)` works — same
  // pattern as tts.test.ts.
  vi.mocked(GoogleAuth).mockImplementation(function () {
    return {
      getClient: vi.fn().mockResolvedValue({
        getAccessToken: vi.fn().mockResolvedValue({ token: "tok-123" }),
      }),
      getProjectId: vi.fn().mockResolvedValue("proj-test"),
    } as unknown as GoogleAuth;
  });
}

function geminiJsonResponse(payload: unknown): Response {
  return new Response(
    JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }],
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}

describe("refineMarkdown — Gemini call shape + post-processing", () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    resetRefineAuthCache();
    mockAuth();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS_JSON", "");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("POSTs the prompt to gemini-2.5-flash generateContent with a structured-output schema", async () => {
    fetchSpy.mockResolvedValue(geminiJsonResponse({ refined_markdown: "Title: Hi" }));

    await refineMarkdown("# Hi");

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(String(url)).toContain("gemini-2.5-flash:generateContent");
    expect(String(url)).toContain("aiplatform.googleapis.com");
    expect(init.headers.Authorization).toBe("Bearer tok-123");

    const body = JSON.parse(init.body);
    // The prompt rides in contents; structured output is FORCED via
    // responseSchema so the model can't wrap the markdown in chat prose —
    // that's the prose-drift guard.
    expect(body.contents[0].parts[0].text).toContain("# Hi");
    expect(body.generationConfig.responseMimeType).toBe("application/json");
    expect(body.generationConfig.responseSchema.required).toContain("refined_markdown");
    // Thinking must stay disabled: thoughts count against maxOutputTokens and
    // starve long documents (observed MAX_TOKENS on an ~87 KB snippet).
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
  });

  it("returns the refined markdown + prompt version", async () => {
    fetchSpy.mockResolvedValue(geminiJsonResponse({ refined_markdown: "Title: Hi\n\nBody." }));

    const out = await refineMarkdown("# Hi\n\nBody.");
    expect(out.refinedMarkdown).toBe("Title: Hi\n\nBody.");
    expect(out.promptVersion).toBe(REFINE_PROMPT_VERSION);
  });

  it("forwards custom instructions into the prompt", async () => {
    fetchSpy.mockResolvedValue(geminiJsonResponse({ refined_markdown: "x" }));

    await refineMarkdown("# Hi", { instructions: "Expand acronyms." });
    const body = JSON.parse(fetchSpy.mock.calls[0][1].body);
    expect(body.contents[0].parts[0].text).toContain("Expand acronyms.");
  });

  it("throws on a non-OK Vertex response", async () => {
    fetchSpy.mockResolvedValue(new Response("boom", { status: 500, statusText: "Internal" }));
    await expect(refineMarkdown("# Hi")).rejects.toThrow(/500/);
  });

  it("throws when the model returns no usable refined_markdown", async () => {
    fetchSpy.mockResolvedValue(geminiJsonResponse({ refined_markdown: "" }));
    await expect(refineMarkdown("# Hi")).rejects.toThrow(/empty|no refined/i);
  });

  it("concatenates multi-part responses (long outputs arrive split)", async () => {
    const full = JSON.stringify({ refined_markdown: "Title: Long\n\n" + "x".repeat(50) });
    const mid = Math.floor(full.length / 2);
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: full.slice(0, mid) }, { text: full.slice(mid) }] },
              finishReason: "STOP",
            },
          ],
        }),
        { status: 200 }
      )
    );
    const out = await refineMarkdown("# Long");
    expect(out.refinedMarkdown).toContain("Title: Long");
  });

  it("surfaces an early finishReason (e.g. MAX_TOKENS) as an error", async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: { parts: [{ text: '{"refined_markdown": "truncat' }] },
              finishReason: "MAX_TOKENS",
            },
          ],
        }),
        { status: 200 }
      )
    );
    await expect(refineMarkdown("# Hi")).rejects.toThrow(/MAX_TOKENS/);
  });

  it("throws when the model output is not valid JSON", async () => {
    fetchSpy.mockResolvedValue(
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }),
        { status: 200 }
      )
    );
    await expect(refineMarkdown("# Hi")).rejects.toThrow();
  });
});
