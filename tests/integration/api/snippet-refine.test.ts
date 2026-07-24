import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/subscription-access", () => ({ getUserSubscription: vi.fn().mockResolvedValue({ tier: "demo" }) }));
vi.mock("@/lib/snippets-db", () => ({
  getSnippet: vi.fn(),
  updateSnippet: vi.fn(),
  deleteSnippet: vi.fn(),
}));
vi.mock("@/lib/refine", () => ({ streamRefineMarkdown: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));

import * as Sentry from "@sentry/nextjs";
import { auth } from "@/auth";
import { getUserSubscription } from "@/lib/subscription-access";
import { getSnippet, updateSnippet } from "@/lib/snippets-db";
import { streamRefineMarkdown } from "@/lib/refine";
import { REFINE_PROMPT_VERSION } from "@/lib/refine-prompt";
import { POST as refinePOST } from "@/app/api/snippets/[id]/refine/route";
import { PATCH } from "@/app/api/snippets/[id]/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "test@example.com" } };

const SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: "550e8400-e29b-41d4-a716-446655440000",
  user_id: "user-uuid-123",
  title: "Hello",
  body_markdown: "# Hello\n\nBody.",
  speech_text: null,
  refined_markdown: null,
  refined_at: null,
  refine_prompt_version: null,
  raw_html: null,
  source_url: null,
  position: -1,
  collection_position: -1,
  archival_status: "active",
  origin: "user" as const,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const CTX = { params: Promise.resolve({ id: SNIPPET.id }) };

function textStream(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

function post(body: unknown): Request {
  return new Request(`http://localhost:3000/api/snippets/${SNIPPET.id}/refine`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

function patch(body: unknown): Request {
  return new Request(`http://localhost:3000/api/snippets/${SNIPPET.id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(SNIPPET);
  // Simulate the real engine: onComplete fires with the FULL text when
  // generation finishes — which is what now triggers the durable server-side
  // save (so a completed refinement survives a lost client PATCH).
  vi.mocked(streamRefineMarkdown).mockImplementation(async (_markdown, opts) => {
    await opts?.onComplete?.("Title: Hello\n\nBody.");
    return textStream("Title: Hello\n\n", "Body.");
  });
});

describe("POST /api/snippets/[id]/refine (streaming)", () => {
  it("401s without a session", async () => {
    vi.mocked(auth).mockResolvedValue(null as never);
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(401);
  });

  it("404s for a missing snippet", async () => {
    vi.mocked(getSnippet).mockResolvedValue(null);
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(404);
  });

  it("streams the refined markdown as plain text with the prompt version in a header", async () => {
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(200);
    // octet-stream, NOT text/plain — Vercel gzips text/* and the compressor
    // buffers the whole stream (user saw the text arrive all at once).
    expect(res.headers.get("content-type")).toContain("application/octet-stream");
    expect(res.headers.get("cache-control")).toContain("no-transform");
    expect(res.headers.get("x-refine-prompt-version")).toBe(REFINE_PROMPT_VERSION);
    expect(await res.text()).toBe("Title: Hello\n\nBody.");
    // The model refines the CANONICAL body.
    expect(streamRefineMarkdown).toHaveBeenCalledWith(SNIPPET.body_markdown, expect.anything());
  });

  it("PERSISTS the completed refinement server-side (durable against a lost client PATCH)", async () => {
    // The reported "failed partway — nothing was saved" bug: the stream
    // completes but the follow-up client PATCH dies on a mobile network drop,
    // losing the refinement. The server now persists on completion (onComplete),
    // independent of the client.
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(200);
    await res.text(); // drain the stream

    expect(updateSnippet).toHaveBeenCalledWith(
      MOCK_SESSION.user.id,
      SNIPPET.id,
      expect.objectContaining({
        refined_markdown: "Title: Hello\n\nBody.",
        refine_prompt_version: REFINE_PROMPT_VERSION,
        refined_at: expect.any(String),
      })
    );
  });

  it("does not break the stream if the server-side persist fails, but reports it to Sentry", async () => {
    vi.mocked(updateSnippet).mockRejectedValueOnce(new Error("db down"));
    const res = await refinePOST(post({}), CTX);
    // The client still gets its 200 + full text and can fall back to its PATCH.
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("Title: Hello\n\nBody.");
    // The silent save-loss is exactly what was invisible before — capture it
    // (onRequestError can't see a failure after the 200 is sent).
    expect(Sentry.captureException).toHaveBeenCalled();
  });

  it("forwards optional custom instructions", async () => {
    await refinePOST(post({ instructions: "Expand acronyms." }), CTX);
    expect(streamRefineMarkdown).toHaveBeenCalledWith(
      SNIPPET.body_markdown,
      expect.objectContaining({ instructions: "Expand acronyms." })
    );
  });

  it("iterates on a previous refinement when base_text is supplied", async () => {
    await refinePOST(post({ base_text: "Title: Hello\n\nBody.", instructions: "Spell out acronyms." }), CTX);
    expect(streamRefineMarkdown).toHaveBeenCalledWith(
      "Title: Hello\n\nBody.",
      expect.objectContaining({ instructions: "Spell out acronyms." })
    );
  });

  it("400s when the snippet has no content to refine", async () => {
    vi.mocked(getSnippet).mockResolvedValue({ ...SNIPPET, body_markdown: "   " });
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(400);
  });

  it("502s when the stream can't even start (auth/model setup failure)", async () => {
    vi.mocked(streamRefineMarkdown).mockRejectedValue(new Error("Vertex exploded"));
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(JSON.stringify(json)).not.toContain("exploded");
  });
});

describe("PATCH /api/snippets/[id] — refined_markdown lifecycle", () => {
  it("accepts a refinement (string) and stamps version + refined_at", async () => {
    const res = await PATCH(
      patch({ refined_markdown: "Title: Hello\n\nBody.", refine_prompt_version: "v2" }),
      CTX
    );
    expect(res.status).toBe(200);
    const sent = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(sent.refined_markdown).toBe("Title: Hello\n\nBody.");
    expect(sent.refine_prompt_version).toBe("v2");
    expect(typeof sent.refined_at).toBe("string");
  });

  it("reverts a refinement (explicit null) and clears the metadata", async () => {
    const res = await PATCH(patch({ refined_markdown: null }), CTX);
    expect(res.status).toBe(200);
    const sent = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(sent.refined_markdown).toBeNull();
    expect(sent.refined_at).toBeNull();
    expect(sent.refine_prompt_version).toBeNull();
  });

  it("CLEARS a stale refinement when body_markdown changes", async () => {
    vi.mocked(getSnippet).mockResolvedValue({
      ...SNIPPET,
      refined_markdown: "Title: Hello\n\nBody.",
    });
    const res = await PATCH(patch({ body_markdown: "# Hello\n\nEdited body." }), CTX);
    expect(res.status).toBe(200);
    const sent = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(sent.body_markdown).toBe("# Hello\n\nEdited body.");
    expect(sent.refined_markdown).toBeNull(); // refinement described the OLD body
  });

  it("keeps the refinement when body_markdown is saved unchanged", async () => {
    vi.mocked(getSnippet).mockResolvedValue({
      ...SNIPPET,
      refined_markdown: "Title: Hello\n\nBody.",
    });
    const res = await PATCH(patch({ body_markdown: SNIPPET.body_markdown }), CTX);
    expect(res.status).toBe(200);
    const sent = vi.mocked(updateSnippet).mock.calls[0][2];
    expect("refined_markdown" in sent).toBe(false);
  });
});

describe("refine — subscription gating", () => {
  it("403s a free-tier user before touching the snippet or the LLM", async () => {
    vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
    vi.mocked(getUserSubscription).mockResolvedValueOnce({ tier: "free", freeReason: "trial-ended" });
    const req = new Request("http://localhost:3000/api/snippets/x/refine", {
      method: "POST",
      body: JSON.stringify({}),
      headers: { "Content-Type": "application/json" },
    });
    const res = await refinePOST(req, { params: Promise.resolve({ id: "x" }) } as never);
    expect(res.status).toBe(403);
    expect(getSnippet).not.toHaveBeenCalled();
    expect(streamRefineMarkdown).not.toHaveBeenCalled();
  });
});
