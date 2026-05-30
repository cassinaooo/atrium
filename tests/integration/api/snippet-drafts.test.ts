import { describe, it, expect, vi, beforeEach } from "vitest";
import type { SnippetDraft } from "@/lib/snippets-db";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ consumeDraft: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { consumeDraft } from "@/lib/snippets-db";
import { GET } from "@/app/api/snippets/drafts/[id]/route";

const MOCK_SESSION = { user: { id: "google-uid-abc" } };
const ID = "660e8400-e29b-41d4-a716-446655440000";

const MOCK_DRAFT: SnippetDraft = {
  id: ID,
  user_id: "user-uuid-123",
  title: null,
  body_markdown: "shared text",
  raw_html: null,
  source_url: "https://example.com",
  created_at: new Date().toISOString(),
};

const CTX = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(consumeDraft).mockResolvedValue(MOCK_DRAFT);
});

describe("GET /api/snippets/drafts/[id]", () => {
  it("consumes and returns the draft", async () => {
    const res = await GET(new Request(`http://localhost:3000/api/snippets/drafts/${ID}`), CTX);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.draft.body_markdown).toBe("shared text");
    expect(consumeDraft).toHaveBeenCalledWith("google-uid-abc", ID);
  });

  it("404 when the draft is missing or already consumed", async () => {
    vi.mocked(consumeDraft).mockResolvedValueOnce(null as never);
    const res = await GET(new Request(`http://localhost:3000/api/snippets/drafts/${ID}`), CTX);
    expect(res.status).toBe(404);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await GET(new Request(`http://localhost:3000/api/snippets/drafts/${ID}`), CTX);
    expect(res.status).toBe(401);
  });
});
