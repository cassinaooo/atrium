import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ updateSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { updateSnippet } from "@/lib/snippets-db";
import { POST as rawPOST } from "@/app/api/snippets/reorder/route";

// withLogging requires the (req, ctx) route context; this route ignores ctx, so
// inject a stub and keep the call sites terse (matches the api-test CTX pattern).
const CTX = { params: Promise.resolve({}) };
const POST = (req: Request) => rawPOST(req, CTX);

const MOCK_SESSION = { user: { id: "google-uid-abc" } };

function req(body: unknown): Request {
  return new Request("http://localhost:3000/api/snippets/reorder", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(updateSnippet).mockResolvedValue(undefined);
});

describe("POST /api/snippets/reorder", () => {
  it("writes the midpoint position between neighbors", async () => {
    const res = await POST(req({ id: "snip-1", prevPosition: 2, nextPosition: 4 }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ position: 3 });
    expect(updateSnippet).toHaveBeenCalledWith("google-uid-abc", "snip-1", { position: 3 });
  });

  it("handles a drop at the top (prev null)", async () => {
    const res = await POST(req({ id: "snip-1", prevPosition: null, nextPosition: 4 }));
    expect(await res.json()).toEqual({ position: 3 });
  });

  it("400 on a missing id", async () => {
    const res = await POST(req({ prevPosition: 1, nextPosition: 2 }));
    expect(res.status).toBe(400);
    expect(updateSnippet).not.toHaveBeenCalled();
  });

  it("400 on non-numeric positions", async () => {
    const res = await POST(req({ id: "snip-1", prevPosition: "x", nextPosition: 2 }));
    expect(res.status).toBe(400);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await POST(req({ id: "snip-1", prevPosition: 1, nextPosition: 2 }));
    expect(res.status).toBe(401);
  });
});
