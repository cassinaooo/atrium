import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ getSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
// The external Vertex call is mocked — CI never spends TTS tokens.
vi.mock("@/lib/tts", async () => {
  const actual = await vi.importActual<typeof import("@/lib/tts")>("@/lib/tts");
  return {
    ...actual,
    synthesizeSpeech: vi.fn(),
  };
});

import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { synthesizeSpeech } from "@/lib/tts";
import { GET } from "@/app/api/snippets/[id]/tts/route";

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

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(synthesizeSpeech).mockResolvedValue(FAKE_MP3);
});

describe("GET /api/snippets/[id]/tts", () => {
  it("returns audio/mpeg bytes", async () => {
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("audio/mpeg");
    const buf = Buffer.from(await res.arrayBuffer());
    expect(buf[0]).toBe(0xff); // MP3 frame sync
    expect(buf.equals(FAKE_MP3)).toBe(true);
  });

  it("derives plain speakable text from markdown when no override is set", async () => {
    await GET(ttsReq(), CTX);
    expect(synthesizeSpeech).toHaveBeenCalledTimes(1);
    const spokenText = vi.mocked(synthesizeSpeech).mock.calls[0][0];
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
    expect(synthesizeSpeech).toHaveBeenCalledWith(
      "A hand-tuned spoken script.",
      expect.anything()
    );
  });

  it("404 when the snippet is not found", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce(null as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(404);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(401);
    expect(synthesizeSpeech).not.toHaveBeenCalled();
  });

  it("500 when synthesis fails", async () => {
    vi.mocked(synthesizeSpeech).mockRejectedValueOnce(new Error("vertex down"));
    const res = await GET(ttsReq(), CTX);
    expect(res.status).toBe(500);
  });
});
