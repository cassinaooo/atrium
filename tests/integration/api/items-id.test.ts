import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/db", () => ({
  updateItem: vi.fn(),
  deleteItem: vi.fn(),
  getTopPosition: vi.fn(),
  topCollectionPosition: vi.fn(() => -123),
}));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import { updateItem, deleteItem, getTopPosition } from "@/lib/db";
import { PATCH, DELETE } from "@/app/api/items/[id]/route";

const MOCK_SESSION = { user: { id: "google-uid-abc" } };
const ID = "550e8400-e29b-41d4-a716-446655440000";

function patchReq(body: unknown): Request {
  return new Request(`http://localhost:3000/api/items/${ID}`, {
    method: "PATCH",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}
const CTX = { params: Promise.resolve({ id: ID }) };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
  vi.mocked(updateItem).mockResolvedValue();
  vi.mocked(deleteItem).mockResolvedValue();
  vi.mocked(getTopPosition).mockResolvedValue(-7);
});

describe("PATCH /api/items/[id]", () => {
  it("updates title, returns ok", async () => {
    const res = await PATCH(patchReq({ title: "New" }), CTX);
    expect(res.status).toBe(200);
    expect(updateItem).toHaveBeenCalledWith("google-uid-abc", ID, { title: "New" });
  });

  it("accepts an archive (status -> archived) without touching position", async () => {
    await PATCH(patchReq({ archival_status: "archived" }), CTX);
    const patch = vi.mocked(updateItem).mock.calls[0][2];
    expect(patch.archival_status).toBe("archived");
    expect("position" in patch).toBe(false);
    expect(getTopPosition).not.toHaveBeenCalled();
  });

  // The behaviour under test: restoring from the archive must land the item at
  // the TOP of the active list, i.e. reuse getTopPosition (smallest - 1), the
  // same convention a freshly-saved link uses.
  it("restoring (status -> active) moves the item to the top of the list", async () => {
    await PATCH(patchReq({ archival_status: "active" }), CTX);
    expect(getTopPosition).toHaveBeenCalledWith("google-uid-abc");
    const patch = vi.mocked(updateItem).mock.calls[0][2];
    expect(patch.archival_status).toBe("active");
    expect(patch.position).toBe(-7);
  });

  it("restore does not override an explicit position when one is supplied", async () => {
    await PATCH(patchReq({ archival_status: "active", position: 42 }), CTX);
    const patch = vi.mocked(updateItem).mock.calls[0][2];
    expect(patch.position).toBe(42);
    expect(getTopPosition).not.toHaveBeenCalled();
  });

  it("400 when no valid fields", async () => {
    const res = await PATCH(patchReq({ bogus: 1 }), CTX);
    expect(res.status).toBe(400);
    expect(updateItem).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await PATCH(patchReq({ title: "x" }), CTX);
    expect(res.status).toBe(401);
  });
});

describe("DELETE /api/items/[id]", () => {
  it("soft-deletes and returns ok", async () => {
    const res = await DELETE(
      new Request(`http://localhost:3000/api/items/${ID}`, { method: "DELETE" }),
      CTX
    );
    expect(res.status).toBe(200);
    expect(deleteItem).toHaveBeenCalledWith("google-uid-abc", ID);
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await DELETE(
      new Request(`http://localhost:3000/api/items/${ID}`, { method: "DELETE" }),
      CTX
    );
    expect(res.status).toBe(401);
  });
});
