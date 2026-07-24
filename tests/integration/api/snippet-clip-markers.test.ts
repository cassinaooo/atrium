import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";
import type { Alignment } from "@/lib/alignment";

// Fast cadence so the bounded relay loop doesn't wait real seconds.
process.env.CLIP_MARKERS_POLL_MS = "5";
process.env.CLIP_MARKERS_WINDOW_MS = "40";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({ getUserTtsModel: vi.fn().mockResolvedValue("gemini-2.5-pro-tts") }));
vi.mock("@/lib/snippets-db", () => ({ getSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
// Storage canonical read + the streaming-row read are mocked; renderClip stays REAL so
// the seg/offsets/key derivation is exercised.
vi.mock("@/lib/alignment", async () => {
  const actual = await vi.importActual<typeof import("@/lib/alignment")>("@/lib/alignment");
  return { ...actual, getStoredAlignment: vi.fn() };
});
vi.mock("@/lib/alignment-db", () => ({ getLatestAlignmentReady: vi.fn() }));

import { auth } from "@/auth";
import { getSnippet } from "@/lib/snippets-db";
import { getStoredAlignment } from "@/lib/alignment";
import { getLatestAlignmentReady } from "@/lib/alignment-db";
import { GET } from "@/app/api/snippets/[id]/clip/markers/route";

const ID = "550e8400-e29b-41d4-a716-446655440000";
const SESSION = { user: { id: "google-uid-abc" } };
const SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: ID, user_id: "u", title: "T",
  body_markdown: "First paragraph that is long enough to speak.\n\nSecond paragraph also long enough to speak aloud.",
  speech_text: null, refined_markdown: null, refined_at: null, refine_prompt_version: null,
  raw_html: null, source_url: null, position: 0, collection_position: 0,
  origin: "user" as const,
  archival_status: "active", created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
};
const ALIGNMENT: Alignment = {
  aligner_version: 1, audio_sec: 5,
  sentences: [{ i: 0, start: 0.3, end: 4.9, score: 0.96 }],
  words: [],
  quality: { ok: true, low_conf_from_index: null, mean_score: 0.96, span_coverage: 0.95 },
};

const req = (seg: string | null) =>
  new Request(`http://x/api/snippets/${ID}/clip/markers${seg === null ? "" : `?seg=${seg}`}`);
const ctx = { params: Promise.resolve({ id: ID }) };
const call = (seg: string | null) => GET(req(seg), ctx as never);

async function lines(res: Response): Promise<Record<string, unknown>[]> {
  const text = await res.text();
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(SNIPPET);
  vi.mocked(getStoredAlignment).mockResolvedValue(null);
  vi.mocked(getLatestAlignmentReady).mockResolvedValue(null);
});

describe("GET /api/snippets/[id]/clip/markers", () => {
  it("401 without a session", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    expect((await call("0")).status).toBe(401);
  });

  it("404 for a snippet the caller doesn't own", async () => {
    vi.mocked(getSnippet).mockResolvedValue(null);
    expect((await call("0")).status).toBe(404);
  });

  it("400 for a missing / out-of-range segment", async () => {
    expect((await call(null)).status).toBe(400);
    expect((await call("99")).status).toBe(400);
  });

  it("emits the canonical object immediately on a cache hit, then closes", async () => {
    vi.mocked(getStoredAlignment).mockResolvedValue(ALIGNMENT);
    const res = await call("0");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/x-ndjson");
    expect(res.headers.get("cache-control")).toContain("no-transform");
    const evts = await lines(res);
    expect(evts).toHaveLength(1);
    expect(evts[0]).toMatchObject({ type: "canonical", seg: 0 });
    expect((evts[0] as { alignment: Alignment }).alignment.audio_sec).toBe(5);
  });

  it("relays a streaming partial, then the canonical once it lands", async () => {
    // No canonical for the first poll, then it appears; a partial row is available throughout.
    vi.mocked(getStoredAlignment).mockResolvedValueOnce(null).mockResolvedValue(ALIGNMENT);
    vi.mocked(getLatestAlignmentReady).mockResolvedValue({
      sentences: [{ i: 0, start: 0.3, end: null }],
      done: false,
      audio_sec: 0.9,
      aligner_version: 1,
    });
    const evts = await lines(await call("0"));
    expect(evts.map((e) => e.type)).toEqual(["partial", "canonical"]);
    expect(evts[0]).toMatchObject({ type: "partial", seg: 0, audio_sec: 0.9 });
  });

  it("does not re-emit an unchanged partial (only advancing frames)", async () => {
    // Canonical never lands within the window; the same partial repeats every poll.
    vi.mocked(getLatestAlignmentReady).mockResolvedValue({
      sentences: [{ i: 0, start: 0.3, end: null }],
      done: false,
      audio_sec: 0.9,
      aligner_version: 1,
    });
    const evts = await lines(await call("0"));
    const partials = evts.filter((e) => e.type === "partial");
    expect(partials).toHaveLength(1); // emitted once despite many polls
    expect(evts.at(-1)).toMatchObject({ type: "timeout" }); // window elapsed → reopen signal
  });
});
