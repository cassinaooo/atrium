import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Snippet } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({
  getSnippet: vi.fn(),
  updateSnippet: vi.fn(),
  deleteSnippet: vi.fn(),
  getTopSnippetPosition: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import {
  getSnippet,
  updateSnippet,
  deleteSnippet,
  getTopSnippetPosition,
} from "@/lib/snippets-db";
import { GET, PATCH, DELETE } from "@/app/api/snippets/[id]/route";

const MOCK_SESSION = { user: { id: "google-uid-abc" } };
const ID = "550e8400-e29b-41d4-a716-446655440000";

const MOCK_SNIPPET: Snippet = {
  short_id: null,
  shared_by_user_id: null,
  shared_by_name: null,
  list_id: null,
  id: ID,
  user_id: "user-uuid-123",
  title: "T",
  body_markdown: "body",
  speech_text: null,
  refined_markdown: null,
  refined_at: null,
  refine_prompt_version: null,
  raw_html: null,
  source_url: null,
  position: 0,
  collection_position: 0,
  archival_status: "active",
  origin: "user" as const,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

function patchReq(body: unknown): Request {
  return new Request(`http://localhost:3000/api/snippets/${ID}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}
const CTX = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(getSnippet).mockResolvedValue(MOCK_SNIPPET);
  vi.mocked(updateSnippet).mockResolvedValue();
  vi.mocked(deleteSnippet).mockResolvedValue();
  vi.mocked(getTopSnippetPosition).mockResolvedValue(-7);
});

describe("GET /api/snippets/[id]", () => {
  it("returns the snippet", async () => {
    const res = await GET(new Request(`http://localhost:3000/api/snippets/${ID}`), CTX);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.snippet.id).toBe(ID);
  });

  it("404 when not found", async () => {
    vi.mocked(getSnippet).mockResolvedValueOnce(null as never);
    const res = await GET(new Request(`http://localhost:3000/api/snippets/${ID}`), CTX);
    expect(res.status).toBe(404);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(new Request(`http://localhost:3000/api/snippets/${ID}`), CTX);
    expect(res.status).toBe(401);
  });
});

describe("PATCH /api/snippets/[id]", () => {
  it("updates title and body, returns ok", async () => {
    const res = await PATCH(patchReq({ title: "New", body_markdown: "new body" }), CTX);
    expect(res.status).toBe(200);
    expect(updateSnippet).toHaveBeenCalledWith("google-uid-abc", ID, {
      title: "New",
      body_markdown: "new body",
    });
  });

  it("updates raw_html when explicitly provided (edit-raw escape hatch)", async () => {
    await PATCH(patchReq({ raw_html: "<p>x</p>" }), CTX);
    const patch = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(patch.raw_html).toBe("<p>x</p>");
  });

  it("accepts archival_status changes", async () => {
    await PATCH(patchReq({ archival_status: "archived" }), CTX);
    const patch = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(patch.archival_status).toBe("archived");
    // Archiving must not reposition.
    expect("position" in patch).toBe(false);
    expect(getTopSnippetPosition).not.toHaveBeenCalled();
  });

  // Restoring a snippet from the archive must land it at the TOP of the active
  // list — same convention a freshly-created snippet uses (getTopSnippetPosition).
  it("restoring (status -> active) moves the snippet to the top of the list", async () => {
    await PATCH(patchReq({ archival_status: "active" }), CTX);
    expect(getTopSnippetPosition).toHaveBeenCalledWith("google-uid-abc");
    const patch = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(patch.archival_status).toBe("active");
    expect(patch.position).toBe(-7);
  });

  it("sets speech_text from a string override", async () => {
    await PATCH(patchReq({ speech_text: "spoken override" }), CTX);
    const patch = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(patch.speech_text).toBe("spoken override");
  });

  it("clears speech_text on explicit null (revert to auto-derive from body)", async () => {
    await PATCH(patchReq({ speech_text: null }), CTX);
    const patch = vi.mocked(updateSnippet).mock.calls[0][2];
    // The route must distinguish explicit null (clear override) from "absent" — the
    // server side of the Regenerate fix.
    expect("speech_text" in patch).toBe(true);
    expect(patch.speech_text).toBeNull();
  });

  it("ignores unknown fields", async () => {
    const res = await PATCH(patchReq({ user_id: "evil", bogus: 1 }), CTX);
    expect(res.status).toBe(400);
    expect(updateSnippet).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await PATCH(patchReq({ title: "x" }), CTX);
    expect(res.status).toBe(401);
  });
});

describe("DELETE /api/snippets/[id]", () => {
  it("soft-deletes and returns ok", async () => {
    const res = await DELETE(new Request(`http://localhost:3000/api/snippets/${ID}`, { method: "DELETE" }), CTX);
    expect(res.status).toBe(200);
    expect(deleteSnippet).toHaveBeenCalledWith("google-uid-abc", ID);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await DELETE(new Request(`http://localhost:3000/api/snippets/${ID}`, { method: "DELETE" }), CTX);
    expect(res.status).toBe(401);
  });
});
