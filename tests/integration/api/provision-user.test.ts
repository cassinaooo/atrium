import { describe, it, expect, vi, beforeEach } from "vitest";

const upsert = vi.fn();
vi.mock("@/lib/supabase", () => ({
  createServiceClient: () => ({ from: () => ({ upsert }) }),
}));
vi.mock("@/lib/shares-db", () => ({ claimPendingShares: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { provisionUser } from "@/lib/provision-user";
import { claimPendingShares } from "@/lib/shares-db";

const USER = {
  googleId: "google-123",
  email: "Bob@Example.com",
  name: "Bob",
  image: "https://img/avatar.png",
};

beforeEach(() => {
  vi.clearAllMocks();
  upsert.mockResolvedValue({ error: null });
  vi.mocked(claimPendingShares).mockResolvedValue(0);
});

describe("provisionUser", () => {
  it("upserts the user keyed on google_id", async () => {
    await provisionUser(USER);
    expect(upsert).toHaveBeenCalledWith(
      {
        google_id: "google-123",
        email: "Bob@Example.com",
        name: "Bob",
        avatar_url: "https://img/avatar.png",
      },
      { onConflict: "google_id" }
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
    upsert.mockResolvedValueOnce({ error: { code: "23505", message: "boom" } });
    expect(await provisionUser(USER)).toBe(false);
    expect(claimPendingShares).not.toHaveBeenCalled();
  });

  it("still signs the user in if claiming throws (best-effort)", async () => {
    vi.mocked(claimPendingShares).mockRejectedValueOnce(new Error("db down"));
    expect(await provisionUser(USER)).toBe(true);
  });
});
