import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/pg", () => ({ execute: vi.fn() }));
vi.mock("@/lib/shares-db", () => ({ claimPendingShares: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { provisionUser } from "@/lib/provision-user";
import { claimPendingShares } from "@/lib/shares-db";
import { execute } from "@/lib/pg";

const USER = {
  googleId: "google-123",
  email: "Bob@Example.com",
  name: "Bob",
  image: "https://img/avatar.png",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(execute).mockResolvedValue(1);
  vi.mocked(claimPendingShares).mockResolvedValue(0);
});

describe("provisionUser", () => {
  it("upserts the user keyed on google_id", async () => {
    await provisionUser(USER);
    expect(execute).toHaveBeenCalledWith(
      expect.stringMatching(/insert into users[\s\S]*on conflict \(google_id\) do update/i),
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

  it("returns false and skips claiming when the upsert fails", async () => {
    vi.mocked(execute).mockRejectedValueOnce(Object.assign(new Error("boom"), { code: "23505" }));
    expect(await provisionUser(USER)).toBe(false);
    expect(claimPendingShares).not.toHaveBeenCalled();
  });

  it("still signs the user in if claiming throws (best-effort)", async () => {
    vi.mocked(claimPendingShares).mockRejectedValueOnce(new Error("db down"));
    expect(await provisionUser(USER)).toBe(true);
  });
});
