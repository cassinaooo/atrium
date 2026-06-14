import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/shares-db", () => ({
  createShare: vi.fn(),
  getReceivedShares: vi.fn(),
  lookupRecipient: vi.fn(),
  getRecentRecipients: vi.fn(),
  acceptShare: vi.fn(),
  rejectShare: vi.fn(),
}));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn().mockReturnValue(true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));
vi.mock("@/lib/push", () => ({ sendShareNotificationToUser: vi.fn() }));

import { auth } from "@/auth";
import { sendShareNotificationToUser } from "@/lib/push";
import {
  createShare,
  getReceivedShares,
  lookupRecipient,
  getRecentRecipients,
  acceptShare,
  rejectShare,
} from "@/lib/shares-db";
import { rateLimit } from "@/lib/rate-limit";
import { GET as listGET, POST as createPOST } from "@/app/api/shares/route";
import { GET as recipientGET } from "@/app/api/shares/recipient/route";
import { GET as recipientsGET } from "@/app/api/shares/recipients/route";
import { PATCH as itemPATCH } from "@/app/api/shares/[id]/route";

const MOCK_SESSION = { user: { id: "google-uid-abc", email: "alice@example.com" } };

function jsonReq(body: unknown, url = "http://localhost:3000/api/shares", method = "POST"): Request {
  return new Request(url, {
    method,
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}
const NO_CTX = { params: Promise.resolve({}) };
const idCtx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(rateLimit).mockReturnValue(true);
  vi.mocked(createShare).mockResolvedValue({
    ok: true,
    status: "received",
    recipientName: "Bob",
    recipientUserId: "recipient-uuid",
    senderName: "Ana",
    title: "The Bitter Lesson",
  });
  vi.mocked(getReceivedShares).mockResolvedValue([]);
  vi.mocked(lookupRecipient).mockResolvedValue({ exists: true, name: "Bob", avatarUrl: null });
  vi.mocked(acceptShare).mockResolvedValue({ itemType: "snippet", deduped: false });
  vi.mocked(rejectShare).mockResolvedValue(true);
});

describe("POST /api/shares", () => {
  const good = { item_type: "snippet", item_id: "snip-1", recipient_email: "bob@example.com" };

  it("creates a share and returns status + recipient name", async () => {
    const res = await createPOST(jsonReq(good), NO_CTX);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toMatchObject({ ok: true, status: "received", recipientName: "Bob" });
    expect(createShare).toHaveBeenCalledWith("google-uid-abc", {
      itemType: "snippet",
      itemId: "snip-1",
      recipientEmail: "bob@example.com",
    });
  });

  it("succeeds for a pending (no-account) recipient with no error", async () => {
    vi.mocked(createShare).mockResolvedValueOnce({
      ok: true,
      status: "pending",
      recipientName: null,
      recipientUserId: null,
      senderName: "Ana",
      title: "The Bitter Lesson",
    });
    const res = await createPOST(jsonReq({ ...good, recipient_email: "future@example.com" }), NO_CTX);
    expect(res.status).toBe(200);
    expect((await res.json()).status).toBe("pending");
  });

  it("pushes a notification to the recipient when the share lands 'received'", async () => {
    const res = await createPOST(jsonReq(good), NO_CTX);
    expect(res.status).toBe(200);
    expect(sendShareNotificationToUser).toHaveBeenCalledWith(
      "recipient-uuid",
      "Ana shared a snippet with you: The Bitter Lesson"
    );
  });

  it("does NOT push for a pending share (recipient has no account yet)", async () => {
    vi.mocked(createShare).mockResolvedValueOnce({
      ok: true,
      status: "pending",
      recipientName: null,
      recipientUserId: null,
      senderName: "Ana",
      title: "The Bitter Lesson",
    });
    const res = await createPOST(jsonReq({ ...good, recipient_email: "future@example.com" }), NO_CTX);
    expect(res.status).toBe(200);
    expect(sendShareNotificationToUser).not.toHaveBeenCalled();
  });

  it("still returns 200 if delivering the push notification fails", async () => {
    vi.mocked(sendShareNotificationToUser).mockRejectedValueOnce(new Error("push down"));
    const res = await createPOST(jsonReq(good), NO_CTX);
    expect(res.status).toBe(200);
  });

  it("404 when the item isn't found / not owned by the sender", async () => {
    vi.mocked(createShare).mockResolvedValueOnce({ ok: false, error: "not_found" });
    const res = await createPOST(jsonReq(good), NO_CTX);
    expect(res.status).toBe(404);
  });

  it("400 on an invalid recipient email", async () => {
    const res = await createPOST(jsonReq({ ...good, recipient_email: "not-an-email" }), NO_CTX);
    expect(res.status).toBe(400);
    expect(createShare).not.toHaveBeenCalled();
  });

  it("400 on an invalid item_type", async () => {
    const res = await createPOST(jsonReq({ ...good, item_type: "wat" }), NO_CTX);
    expect(res.status).toBe(400);
    expect(createShare).not.toHaveBeenCalled();
  });

  it("400 when item_id is missing", async () => {
    const res = await createPOST(jsonReq({ item_type: "link", recipient_email: "bob@example.com" }), NO_CTX);
    expect(res.status).toBe(400);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await createPOST(jsonReq(good), NO_CTX);
    expect(res.status).toBe(401);
  });

  it("429 when rate limited", async () => {
    vi.mocked(rateLimit).mockReturnValueOnce(false);
    const res = await createPOST(jsonReq(good), NO_CTX);
    expect(res.status).toBe(429);
  });
});

describe("GET /api/shares", () => {
  it("returns the recipient's received shares", async () => {
    vi.mocked(getReceivedShares).mockResolvedValueOnce([{ id: "share-1" } as never]);
    const res = await listGET(new Request("http://localhost:3000/api/shares"), NO_CTX);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.shares).toHaveLength(1);
    expect(getReceivedShares).toHaveBeenCalledWith("google-uid-abc");
  });

  it("attaches a content-addressed audioVersion to snippet shares (not links)", async () => {
    vi.mocked(getReceivedShares).mockResolvedValueOnce([
      {
        id: "s-snip",
        item_type: "snippet",
        payload: { title: "T", body_markdown: "hi", speech_text: null, raw_html: null, source_url: null },
      } as never,
      {
        id: "s-link",
        item_type: "link",
        payload: { title: "L", url: "https://x.com", cover_url: null, excerpt: null, content_html: null },
      } as never,
    ]);
    const res = await listGET(new Request("http://localhost:3000/api/shares"), NO_CTX);
    const { shares } = await res.json();
    expect(shares[0].audioVersion).toMatch(/^[0-9a-f]{64}$/);
    expect(shares[1].audioVersion).toBeUndefined();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await listGET(new Request("http://localhost:3000/api/shares"), NO_CTX);
    expect(res.status).toBe(401);
  });
});

describe("GET /api/shares/recipient", () => {
  it("reports an existing account with its display name", async () => {
    const res = await recipientGET(
      new Request("http://localhost:3000/api/shares/recipient?email=bob@example.com"),
      NO_CTX
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ exists: true, name: "Bob", avatarUrl: null });
  });

  it("reports a non-existent account without error", async () => {
    vi.mocked(lookupRecipient).mockResolvedValueOnce({ exists: false, name: null, avatarUrl: null });
    const res = await recipientGET(
      new Request("http://localhost:3000/api/shares/recipient?email=future@example.com"),
      NO_CTX
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ exists: false, name: null, avatarUrl: null });
  });

  it("400 on a malformed email", async () => {
    const res = await recipientGET(
      new Request("http://localhost:3000/api/shares/recipient?email=nope"),
      NO_CTX
    );
    expect(res.status).toBe(400);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await recipientGET(
      new Request("http://localhost:3000/api/shares/recipient?email=bob@example.com"),
      NO_CTX
    );
    expect(res.status).toBe(401);
  });
});

describe("GET /api/shares/recipients", () => {
  it("returns the session user's recent recipients", async () => {
    vi.mocked(getRecentRecipients).mockResolvedValueOnce([
      { email: "bob@example.com", name: "Bob", avatarUrl: "https://x/a.png" },
    ]);
    const res = await recipientsGET(
      new Request("http://localhost:3000/api/shares/recipients"),
      NO_CTX
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      recipients: [{ email: "bob@example.com", name: "Bob", avatarUrl: "https://x/a.png" }],
    });
    expect(getRecentRecipients).toHaveBeenCalledWith("google-uid-abc");
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await recipientsGET(
      new Request("http://localhost:3000/api/shares/recipients"),
      NO_CTX
    );
    expect(res.status).toBe(401);
  });
});

describe("PATCH /api/shares/[id]", () => {
  it("accept materializes and returns the item type", async () => {
    const res = await itemPATCH(jsonReq({ action: "accept" }, "http://localhost:3000/api/shares/share-1", "PATCH"), idCtx("share-1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, item_type: "snippet" });
    expect(acceptShare).toHaveBeenCalledWith("google-uid-abc", "share-1");
  });

  it("reject drops the share", async () => {
    const res = await itemPATCH(jsonReq({ action: "reject" }, "http://localhost:3000/api/shares/share-1", "PATCH"), idCtx("share-1"));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true });
    expect(rejectShare).toHaveBeenCalledWith("google-uid-abc", "share-1");
  });

  it("404 when accept finds nothing claimable", async () => {
    vi.mocked(acceptShare).mockResolvedValueOnce(null);
    const res = await itemPATCH(jsonReq({ action: "accept" }, "http://localhost:3000/api/shares/x", "PATCH"), idCtx("x"));
    expect(res.status).toBe(404);
  });

  it("404 when reject finds nothing claimable", async () => {
    vi.mocked(rejectShare).mockResolvedValueOnce(false);
    const res = await itemPATCH(jsonReq({ action: "reject" }, "http://localhost:3000/api/shares/x", "PATCH"), idCtx("x"));
    expect(res.status).toBe(404);
  });

  it("400 on an unknown action", async () => {
    const res = await itemPATCH(jsonReq({ action: "frobnicate" }, "http://localhost:3000/api/shares/share-1", "PATCH"), idCtx("share-1"));
    expect(res.status).toBe(400);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await itemPATCH(jsonReq({ action: "accept" }, "http://localhost:3000/api/shares/share-1", "PATCH"), idCtx("share-1"));
    expect(res.status).toBe(401);
  });
});
