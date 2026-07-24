import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";
import type { Alignment } from "@/lib/alignment";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserTtsModel: vi.fn().mockResolvedValue("gemini-2.5-pro-tts") }));
vi.mock("@/lib/snippets-db", () => ({ getSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
// Storage read + Cloud Run enqueue + flag mocked; audioCacheKey + planReading stay
// REAL so key/offset behavior is exercised.
vi.mock("@/lib/alignment", async () => {
  const actual = await vi.importActual<typeof import("@/lib/alignment")>("@/lib/alignment");
  return { ...actual, getStoredAlignment: vi.fn() };
});
vi.mock("@/lib/aligner-client", () => ({ requestAlign: vi.fn() }));
vi.mock("@/lib/alignment-flag", () => ({ isAlignmentEnabled: vi.fn() }));

import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { getStoredAlignment } from "@/lib/alignment";
import { requestAlign } from "@/lib/aligner-client";
import { isAlignmentEnabled } from "@/lib/alignment-flag";
import { audioCacheKey } from "@/lib/audio-cache";
import { DEFAULT_MODEL, DEFAULT_SLOT, voiceNameFor } from "@/lib/tts-config";
import { GET } from "@/app/api/snippets/[id]/align/route";

const ID = "550e8400-e29b-41d4-a716-446655440000";
const MOCK_SESSION = { user: { id: "google-uid-abc" } };
// Two paragraphs → seg 0 = heading, seg 1 = body.
const MOCK_SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: ID, user_id: "u", title: "T",
  body_markdown: "# Heading\n\nSome **bold** body text that is long enough to speak aloud.",
  speech_text: null, refined_markdown: null, refined_at: null, refine_prompt_version: null,
  raw_html: null, source_url: null, position: 0, collection_position: 0,
  origin: "user" as const,
  archival_status: "active", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};

const ALIGNMENT: Alignment = {
  aligner_version: 1, audio_sec: 5,
  sentences: [{ i: 0, start: 0.3, end: 4.9, score: 0.96 }],
  words: [{ w: "some", start: 0.3, end: 0.6, score: 0.96 }],
  quality: { ok: true, low_conf_from_index: null, mean_score: 0.96, span_coverage: 0.98 },
};

const CTX = (id = ID) => ({ params: Promise.resolve({ id }) });
const req = (seg: number | string | null) =>
  new Request(`http://localhost:3000/api/snippets/${ID}/align${seg === null ? "" : `?seg=${seg}`}`);

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(getStoredAlignment).mockResolvedValue(null);
  vi.mocked(requestAlign).mockResolvedValue(true);
  vi.mocked(isAlignmentEnabled).mockReturnValue(true);
});

describe("GET /api/snippets/[id]/align", () => {
  it("hit: returns the stored alignment JSON (200, no-store) without enqueuing", async () => {
    vi.mocked(getStoredAlignment).mockResolvedValueOnce(ALIGNMENT);
    const res = await GET(req(1), CTX());
    expect(res.status).toBe(200);
    // Must NOT be browser-cached: the URL isn't content-addressed, so a re-chunk
    // returns a different body at the same URL — an immutable cache pinned stale
    // alignment (see the route comment). The hook caches per session in memory.
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(await res.json()).toEqual(ALIGNMENT);
    expect(requestAlign).not.toHaveBeenCalled();
  });

  it("looks the alignment up by the SAME content-addressed key as the audio", async () => {
    await GET(req(1), CTX());
    // The route's key must equal audioCacheKey(spokenText) for seg 1 ("body text").
    const lookedUpKey = vi.mocked(getStoredAlignment).mock.calls[0][0];
    // Derive seg-1 spoken text the way the route does (via the real pipeline).
    const { planReading } = await import("@/lib/plan-reading");
    const { readingMarkdown } = await import("@/lib/reading-markdown");
    const spoken = planReading(readingMarkdown(MOCK_SNIPPET))[1].spoken;
    expect(lookedUpKey).toBe(audioCacheKey(spoken, voiceNameFor(DEFAULT_MODEL, DEFAULT_SLOT), DEFAULT_MODEL));
  });

  it("miss + enabled: 204 and fires a non-blocking align request with key + offsets", async () => {
    const res = await GET(req(1), CTX());
    expect(res.status).toBe(204);
    expect(requestAlign).toHaveBeenCalledTimes(1);
    const body = vi.mocked(requestAlign).mock.calls[0][0];
    expect(body.snippet_id).toBe(ID);
    expect(body.seg).toBe(1);
    expect(typeof body.audio_key).toBe("string");
    expect(body.speech_text).toContain("bold");
    expect(body.sentence_offsets[0]).toBe(0); // partition starts at 0
  });

  it("miss + DISABLED: 204 but does NOT enqueue (estimate stays the default)", async () => {
    vi.mocked(isAlignmentEnabled).mockReturnValue(false);
    const res = await GET(req(1), CTX());
    expect(res.status).toBe(204);
    expect(requestAlign).not.toHaveBeenCalled();
  });

  it("400 when seg is missing or out of range", async () => {
    expect((await GET(req(null), CTX())).status).toBe(400);
    expect((await GET(req(99), CTX())).status).toBe(400);
    expect((await GET(req("abc"), CTX())).status).toBe(400);
  });

  it("404 when the snippet is not found", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce(null as never);
    expect((await GET(req(0), CTX())).status).toBe(404);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(req(0), CTX());
    expect(res.status).toBe(401);
    expect(getStoredAlignment).not.toHaveBeenCalled();
  });
});
