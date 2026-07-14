import { describe, it, expect, vi, beforeEach } from "vitest";
import { runSavePassage, runSaveLink } from "@/lib/mcp-tools";
import { savePassage, saveLink, SaveContentError } from "@/lib/save-content";
import { rateLimit } from "@/lib/rate-limit";

vi.mock("@/lib/save-content", async () => {
  const actual = await vi.importActual<typeof import("@/lib/save-content")>(
    "@/lib/save-content"
  );
  return {
    ...actual, // keep the real SaveContentError class
    savePassage: vi.fn(),
    saveLink: vi.fn(),
  };
});
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn() }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(rateLimit).mockReturnValue(true);
});

describe("runSavePassage", () => {
  it("passes the caller's google_id + args through to savePassage and confirms", async () => {
    vi.mocked(savePassage).mockResolvedValue({ id: "s1", title: "My Note" } as never);
    const res = await runSavePassage("google-abc", {
      text: "hello",
      title: "My Note",
      source_url: "https://ex.com",
    });
    // Third arg 'agent': connector saves are origin-tagged for analytics.
    expect(savePassage).toHaveBeenCalledWith(
      "google-abc",
      {
        text: "hello",
        title: "My Note",
        sourceUrl: "https://ex.com",
      },
      "agent"
    );
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain("My Note");
  });

  it("returns a non-throwing tool error for empty input", async () => {
    vi.mocked(savePassage).mockRejectedValue(
      new SaveContentError("Passage text is empty")
    );
    const res = await runSavePassage("g", { text: "" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/empty/i);
  });

  it("blocks and does not save when rate-limited", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await runSavePassage("g", { text: "hi" });
    expect(res.isError).toBe(true);
    expect(savePassage).not.toHaveBeenCalled();
  });

  it("rethrows unexpected errors (so they surface as a real failure)", async () => {
    vi.mocked(savePassage).mockRejectedValue(new Error("db down"));
    await expect(runSavePassage("g", { text: "hi" })).rejects.toThrow("db down");
  });
});

describe("runSaveLink", () => {
  it("saves a link scoped to the caller and confirms with the title", async () => {
    vi.mocked(saveLink).mockResolvedValue({ id: "i1", title: "Article" } as never);
    const res = await runSaveLink("google-x", { url: "https://ex.com/a" });
    expect(saveLink).toHaveBeenCalledWith(
      "google-x",
      {
        url: "https://ex.com/a",
        title: undefined,
      },
      "agent" // connector saves are origin-tagged for analytics
    );
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain("Article");
  });

  it("surfaces an SSRF/validation rejection as a tool error, not a throw", async () => {
    vi.mocked(saveLink).mockRejectedValue(new SaveContentError("Blocked address"));
    const res = await runSaveLink("g", { url: "http://169.254.169.254" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/blocked/i);
  });
});
