import { describe, it, expect, vi, beforeEach } from "vitest";

// isImportConnectionLive is the durable-revocation predicate for the bulk-import
// bearer: a derived token stays valid only while the SAME connection generation
// it was minted from is live. A disconnect deletes every oauth_token row; a later
// reconnect creates fresh rows that all POSTDATE the token's iat — so the token
// must NOT revive.

vi.mock("@/lib/pg", () => ({ queryOne: vi.fn(), execute: vi.fn() }));

import { queryOne } from "@/lib/pg";
import { isImportConnectionLive } from "@/lib/mcp-connection";

const IAT = 1_000_000_000_000; // token issued at this instant

beforeEach(() => vi.clearAllMocks());

describe("isImportConnectionLive", () => {
  it("accepts a token whose connection predates iat and is still live", async () => {
    vi.mocked(queryOne).mockResolvedValue({
      live: true,
      earliest: new Date(IAT - 60_000).toISOString(), // connected a minute before mint
    } as never);
    expect(await isImportConnectionLive("g", IAT)).toBe(true);
  });

  it("rejects when there is no live grant (fully disconnected)", async () => {
    vi.mocked(queryOne).mockResolvedValue({ live: false, earliest: null } as never);
    expect(await isImportConnectionLive("g", IAT)).toBe(false);
  });

  it("rejects a token after disconnect→reconnect (earliest grant now postdates iat)", async () => {
    // Reconnect created a brand-new grant AFTER the token was minted.
    vi.mocked(queryOne).mockResolvedValue({
      live: true,
      earliest: new Date(IAT + 5_000).toISOString(),
    } as never);
    expect(await isImportConnectionLive("g", IAT)).toBe(false);
  });

  it("falls back to the live-grant check for a legacy token with no iat", async () => {
    vi.mocked(queryOne).mockResolvedValue({
      live: true,
      earliest: new Date(IAT + 5_000).toISOString(),
    } as never);
    // iat === null → don't apply the generation check, just require a live grant.
    expect(await isImportConnectionLive("g", null)).toBe(true);
  });

  it("rejects a null row (no connection at all)", async () => {
    vi.mocked(queryOne).mockResolvedValue(null as never);
    expect(await isImportConnectionLive("g", IAT)).toBe(false);
  });
});
