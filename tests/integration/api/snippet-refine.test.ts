import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({
  getSnippet: vi.fn(),
  updateSnippet: vi.fn(),
  deleteSnippet: vi.fn(),
}));
vi.mock("@/lib/refine", () => ({ refineMarkdown: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { getSnippet, updateSnippet } from "@/lib/snippets-db";
import { refineMarkdown } from "@/lib/refine";
import { POST as refinePOST } from "@/app/api/snippets/[id]/refine/route";
import { PATCH } from "@/app/api/snippets/[id]/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "test@example.com" } };

const SNIPPET: Snippet = {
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
  archival_status: "active",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

const CTX = { params: Promise.resolve({ id: SNIPPET.id }) };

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
  vi.mocked(refineMarkdown).mockResolvedValue({
    refinedMarkdown: "Title: Hello\n\nBody.",
    promptVersion: "v1",
  });
});

describe("POST /api/snippets/[id]/refine", () => {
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

  it("returns a PREVIEW (refined markdown + version) without persisting anything", async () => {
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.refined_markdown).toBe("Title: Hello\n\nBody.");
    expect(json.prompt_version).toBe("v1");
    // Preview-only: persisting happens via PATCH on Accept, so a discarded
    // refinement leaves no trace.
    expect(updateSnippet).not.toHaveBeenCalled();
    // The model refines the CANONICAL body.
    expect(refineMarkdown).toHaveBeenCalledWith(SNIPPET.body_markdown, expect.anything());
  });

  it("forwards optional custom instructions", async () => {
    await refinePOST(post({ instructions: "Expand acronyms." }), CTX);
    expect(refineMarkdown).toHaveBeenCalledWith(
      SNIPPET.body_markdown,
      expect.objectContaining({ instructions: "Expand acronyms." })
    );
  });

  it("400s when the snippet has no content to refine", async () => {
    vi.mocked(getSnippet).mockResolvedValue({ ...SNIPPET, body_markdown: "   " });
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(400);
  });

  it("502s when the model call fails (with no body leaked)", async () => {
    vi.mocked(refineMarkdown).mockRejectedValue(new Error("Vertex exploded"));
    const res = await refinePOST(post({}), CTX);
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(JSON.stringify(json)).not.toContain("exploded");
  });
});

describe("PATCH /api/snippets/[id] — refined_markdown lifecycle", () => {
  it("accepts a refinement (string) and stamps version + refined_at", async () => {
    const res = await PATCH(
      patch({ refined_markdown: "Title: Hello\n\nBody.", refine_prompt_version: "v1" }),
      CTX
    );
    expect(res.status).toBe(200);
    const sent = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(sent.refined_markdown).toBe("Title: Hello\n\nBody.");
    expect(sent.refine_prompt_version).toBe("v1");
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
