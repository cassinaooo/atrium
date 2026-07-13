import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/pg", () => ({ queryOne: vi.fn() }));
vi.mock("@/lib/shares-db", () => ({ claimPendingShares: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ createSnippet: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { provisionUser } from "@/lib/provision-user";
import { claimPendingShares } from "@/lib/shares-db";
import { createSnippet } from "@/lib/snippets-db";
import { DEFAULT_PASSAGE } from "@/lib/default-passage";
import { queryOne } from "@/lib/pg";

const USER = {
  googleId: "google-123",
  email: "Bob@Example.com",
  name: "Bob",
  image: "https://img/avatar.png",
};

beforeEach(() => {
  vi.clearAllMocks();
  // Default: a brand-new user (INSERT branch → seeds the default passage).
  vi.mocked(queryOne).mockResolvedValue({ inserted: true });
  vi.mocked(claimPendingShares).mockResolvedValue(0);
  vi.mocked(createSnippet).mockResolvedValue({} as never);
});

describe("provisionUser", () => {
  it("upserts the user keyed on google_id and detects a fresh insert via xmax", async () => {
    await provisionUser(USER);
    expect(queryOne).toHaveBeenCalledWith(
      expect.stringMatching(
        /insert into users[\s\S]*on conflict \(google_id\) do update[\s\S]*returning \(xmax = 0\) as inserted/i
      ),
      ["google-123", "Bob@Example.com", "Bob", "https://img/avatar.png"]
    );
  });

  it("claims any pending shares for the user's email on sign-in", async () => {
    await provisionUser(USER);
    expect(claimPendingShares).toHaveBeenCalledWith("google-123", "Bob@Example.com");
  });

  it("returns true on success", async () => {
    expect(await provisionUser(USER)).toBe(true);
  });

  it("seeds the default passage for a brand-new user (INSERT branch)", async () => {
    await provisionUser(USER);
    expect(createSnippet).toHaveBeenCalledWith("google-123", DEFAULT_PASSAGE);
  });

  it("does NOT seed the default passage for a returning user (UPDATE branch)", async () => {
    vi.mocked(queryOne).mockResolvedValueOnce({ inserted: false });
    await provisionUser(USER);
    expect(createSnippet).not.toHaveBeenCalled();
  });

  it("still signs the user in if seeding the default passage throws (best-effort)", async () => {
    vi.mocked(createSnippet).mockRejectedValueOnce(new Error("seed boom"));
    expect(await provisionUser(USER)).toBe(true);
  });

  it("returns false and skips claiming + seeding when the upsert fails", async () => {
    vi.mocked(queryOne).mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "23505" }));
    expect(await provisionUser(USER)).toBe(false);
    expect(claimPendingShares).not.toHaveBeenCalled();
    expect(createSnippet).not.toHaveBeenCalled();
  });

  it("still signs the user in if claiming throws (best-effort)", async () => {
    vi.mocked(claimPendingShares).mockRejectedValueOnce(new Error("db down"));
    expect(await provisionUser(USER)).toBe(true);
  });
});
