import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";

// POST /api/agents/v1/import — the bulk-import endpoint behind an ephemeral
// bearer minted by the begin_import_session MCP tool. Uses the REAL
// import-session token lib (signed with the test secret) and mocks the seams.

vi.mock("@/lib/save-content", async () => {
  const actual = await vi.importActual<typeof import("@/lib/save-content")>(
    "@/lib/save-content"
  );
  return { ...actual, savePassage: vi.fn() };
});
vi.mock("@/lib/lists-db", () => ({ addToList: vi.fn() }));
vi.mock("@/lib/mcp-connection", () => ({ isImportConnectionLive: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn(() => true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { savePassage, SaveContentError } from "@/lib/save-content";
import { addToList } from "@/lib/lists-db";
import { isImportConnectionLive } from "@/lib/mcp-connection";
import { rateLimit } from "@/lib/rate-limit";
import { mintImportToken } from "@/lib/import-session";
import { POST as rawPOST } from "@/app/api/agents/v1/import/route";

const CTX = { params: Promise.resolve({}) };
const importPOST = (req: Request) => rawPOST(req, CTX);

const SECRET = "test-import-secret";
let TOKEN: string;

beforeAll(() => {
  vi.stubEnv("MCP_AUTH_SECRET", SECRET);
  TOKEN = mintImportToken("google-abc").token;
});

function req(body: unknown, token?: string): Request {
  return new Request("http://localhost:3000/api/agents/v1/import", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
}

const SNIPPET = (over: Record<string, unknown> = {}) =>
  ({ id: "s1", title: "One", ...over }) as never;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(rateLimit).mockReturnValue(true);
  // Connected by default — the token only works while the SAME connection
  // generation it was minted from is still live.
  vi.mocked(isImportConnectionLive).mockResolvedValue(true);
});

describe("POST /api/agents/v1/import — auth", () => {
  it("401 without a bearer token", async () => {
    const res = await importPOST(req({ passages: [{ text: "x" }] }));
    expect(res.status).toBe(401);
    expect(savePassage).not.toHaveBeenCalled();
  });

  it("401 on a garbage token", async () => {
    const res = await importPOST(req({ passages: [{ text: "x" }] }, "not-a-token"));
    expect(res.status).toBe(401);
  });

  it("401 when the parent MCP connection has been revoked (disconnect kills tokens)", async () => {
    vi.mocked(isImportConnectionLive).mockResolvedValue(false);
    const res = await importPOST(req({ passages: [{ text: "x" }] }, TOKEN));
    expect(res.status).toBe(401);
    expect(savePassage).not.toHaveBeenCalled();
  });

  it("passes the token's iat to the connection check (durable revocation across reconnect)", async () => {
    // The route must forward the token's issued-at so isImportConnectionLive can
    // reject a token whose connection generation was torn down and re-created.
    vi.mocked(savePassage).mockResolvedValue(SNIPPET({ id: "a", title: "One" }));
    await importPOST(req({ passages: [{ text: "x" }] }, TOKEN));
    expect(isImportConnectionLive).toHaveBeenCalledWith("google-abc", expect.any(Number));
  });
});

describe("POST /api/agents/v1/import — saving", () => {
  it("saves each passage origin-tagged 'agent' for the token's user", async () => {
    vi.mocked(savePassage)
      .mockResolvedValueOnce(SNIPPET({ id: "a", title: "One" }))
      .mockResolvedValueOnce(SNIPPET({ id: "b", title: "Two" }));
    const res = await importPOST(
      req({ passages: [{ text: "one" }, { text: "two", title: "Two" }] }, TOKEN)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.saved).toEqual([
      { id: "a", title: "One" },
      { id: "b", title: "Two" },
    ]);
    expect(savePassage).toHaveBeenNthCalledWith(
      1,
      "google-abc",
      { text: "one", title: undefined, sourceUrl: undefined },
      "agent"
    );
  });

  it("adds saved passages to a list when list_id is provided", async () => {
    vi.mocked(savePassage).mockResolvedValue(SNIPPET({ id: "a" }));
    const res = await importPOST(
      req({ passages: [{ text: "one" }], list_id: "l1" }, TOKEN)
    );
    expect(res.status).toBe(200);
    expect(addToList).toHaveBeenCalledWith("google-abc", "l1", "passage", "a");
  });

  it("reports per-item validation failures alongside successes", async () => {
    vi.mocked(savePassage)
      .mockResolvedValueOnce(SNIPPET({ id: "a", title: "Kept" }))
      .mockRejectedValueOnce(new SaveContentError("Passage text is empty"));
    const res = await importPOST(
      req({ passages: [{ text: "ok" }, { text: "" }] }, TOKEN)
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.saved).toHaveLength(1);
    expect(body.errors).toHaveLength(1);
    expect(body.errors[0]).toMatchObject({ index: 1 });
  });

  it("400 on an empty passages array", async () => {
    const res = await importPOST(req({ passages: [] }, TOKEN));
    expect(res.status).toBe(400);
  });

  it("rejects more than 50 passages per request", async () => {
    const passages = Array.from({ length: 51 }, (_, i) => ({ text: `p${i}` }));
    const res = await importPOST(req({ passages }, TOKEN));
    expect(res.status).toBe(400);
    expect(savePassage).not.toHaveBeenCalled();
  });

  it("429 when the per-user import rate limit is exhausted", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await importPOST(req({ passages: [{ text: "x" }] }, TOKEN));
    expect(res.status).toBe(429);
    expect(savePassage).not.toHaveBeenCalled();
  });
});
