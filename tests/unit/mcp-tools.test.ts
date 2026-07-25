import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AGENT_TOOL_NAMES,
  registerAtriumTools,
  runSavePassage,
  runSavePassages,
  runSavePassagesFromUrls,
  runListPassages,
  runGetPassage,
  runListLists,
  runCreateList,
  runAddPassagesToList,
  runRemoveFromList,
  runBeginImportSession,
} from "@/lib/mcp-tools";
import { savePassage, SaveContentError } from "@/lib/save-content";
import { fetchPassageText, PassageFetchError } from "@/lib/fetch-passage-text";
import { getSnippets, getArchivedSnippets, getSnippet } from "@/lib/snippets-db";
import { getLists, createList, addToList, removeFromList } from "@/lib/lists-db";
import { mintImportToken } from "@/lib/import-session";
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
vi.mock("@/lib/fetch-passage-text", async () => {
  const actual = await vi.importActual<typeof import("@/lib/fetch-passage-text")>(
    "@/lib/fetch-passage-text"
  );
  return { ...actual, fetchPassageText: vi.fn() };
});
vi.mock("@/lib/snippets-db", () => ({
  getSnippets: vi.fn(),
  getArchivedSnippets: vi.fn(),
  getSnippet: vi.fn(),
}));
vi.mock("@/lib/lists-db", () => ({
  getLists: vi.fn(),
  createList: vi.fn(),
  addToList: vi.fn(),
  removeFromList: vi.fn(),
}));
vi.mock("@/lib/import-session", () => ({ mintImportToken: vi.fn() }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn() }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(rateLimit).mockReturnValue(true);
});

const SNIPPET = (over: Record<string, unknown> = {}) =>
  ({
    id: "s1",
    title: "My Note",
    body_markdown: "hello world",
    source_url: null,
    list_id: null,
    archival_status: "active",
    created_at: "2026-07-25T00:00:00.000Z",
    ...over,
  }) as never;

// ---------------------------------------------------------------------------
// Tool registration — the single place the agent-visible surface is defined.
// ---------------------------------------------------------------------------

describe("registerAtriumTools", () => {
  it("registers exactly the approved tool surface (no save_link, no destructive ops)", () => {
    const registerTool = vi.fn();
    registerAtriumTools({ registerTool } as never, "google-abc");

    const names = registerTool.mock.calls.map((c) => c[0]).sort();
    expect(names).toEqual([...AGENT_TOOL_NAMES].sort());

    // The article/link insert is REMOVED from the agentic surface.
    expect(names).not.toContain("save_link");
    // Write + safe-read only: no archive/delete of passages or lists.
    for (const n of names) {
      expect(n).not.toMatch(/delete|archive/);
    }
  });

  it("exposes the passages + lists surface", () => {
    expect([...AGENT_TOOL_NAMES].sort()).toEqual(
      [
        "get_started",
        "save_passage",
        "save_passages",
        "save_passages_from_urls",
        "list_passages",
        "get_passage",
        "list_lists",
        "create_list",
        "add_passages_to_list",
        "remove_passages_from_list",
        "begin_import_session",
      ].sort()
    );
  });
});

// ---------------------------------------------------------------------------
// save_passage (unchanged single-item path)
// ---------------------------------------------------------------------------

describe("runSavePassage", () => {
  it("passes the caller's google_id + args through to savePassage and confirms", async () => {
    vi.mocked(savePassage).mockResolvedValue(SNIPPET());
    const res = await runSavePassage("google-abc", {
      text: "hello",
      title: "My Note",
      source_url: "https://ex.com",
    });
    // Third arg 'agent': connector saves are origin-tagged for analytics.
    expect(savePassage).toHaveBeenCalledWith(
      "google-abc",
      { text: "hello", title: "My Note", sourceUrl: "https://ex.com" },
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

// ---------------------------------------------------------------------------
// save_passages (batch)
// ---------------------------------------------------------------------------

describe("runSavePassages", () => {
  it("saves every passage in the batch, origin-tagged, and reports the count", async () => {
    vi.mocked(savePassage)
      .mockResolvedValueOnce(SNIPPET({ id: "a", title: "One" }))
      .mockResolvedValueOnce(SNIPPET({ id: "b", title: "Two" }));
    const res = await runSavePassages("google-abc", {
      passages: [{ text: "one" }, { text: "two", title: "Two" }],
    });
    expect(res.isError).toBeFalsy();
    expect(savePassage).toHaveBeenCalledTimes(2);
    expect(savePassage).toHaveBeenNthCalledWith(
      1,
      "google-abc",
      { text: "one", title: undefined, sourceUrl: undefined },
      "agent"
    );
    expect(res.content[0].text).toMatch(/2/);
  });

  it("consumes ONE rate-limit slot for the whole batch", async () => {
    vi.mocked(savePassage).mockResolvedValue(SNIPPET());
    await runSavePassages("g", {
      passages: [{ text: "a" }, { text: "b" }, { text: "c" }],
    });
    expect(rateLimit).toHaveBeenCalledTimes(1);
  });

  it("rejects a batch over 50 items without saving anything", async () => {
    const passages = Array.from({ length: 51 }, (_, i) => ({ text: `p${i}` }));
    const res = await runSavePassages("g", { passages });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/50/);
    expect(savePassage).not.toHaveBeenCalled();
  });

  it("rejects an empty batch", async () => {
    const res = await runSavePassages("g", { passages: [] });
    expect(res.isError).toBe(true);
    expect(savePassage).not.toHaveBeenCalled();
  });

  it("reports per-item failures while keeping successful saves", async () => {
    vi.mocked(savePassage)
      .mockResolvedValueOnce(SNIPPET({ title: "Kept" }))
      .mockRejectedValueOnce(new SaveContentError("Passage text is empty"));
    const res = await runSavePassages("g", {
      passages: [{ text: "ok" }, { text: "" }],
    });
    // Partial success is NOT a tool error — the agent needs to see what landed.
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toMatch(/Kept/);
    expect(res.content[0].text).toMatch(/empty/i);
  });

  it("blocks the whole batch when rate-limited", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await runSavePassages("g", { passages: [{ text: "a" }] });
    expect(res.isError).toBe(true);
    expect(savePassage).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// save_passages_from_urls (raw text/markdown only)
// ---------------------------------------------------------------------------

describe("runSavePassagesFromUrls", () => {
  it("fetches each URL server-side and saves the text verbatim with the source url", async () => {
    vi.mocked(fetchPassageText).mockResolvedValue({ text: "# Chapter 1\n\nBody." });
    vi.mocked(savePassage).mockResolvedValue(SNIPPET({ title: "Chapter 1" }));
    const res = await runSavePassagesFromUrls("google-abc", {
      urls: [{ url: "https://ex.com/ch1.md", title: "Chapter 1" }],
    });
    expect(fetchPassageText).toHaveBeenCalledWith("https://ex.com/ch1.md");
    expect(savePassage).toHaveBeenCalledWith(
      "google-abc",
      {
        text: "# Chapter 1\n\nBody.",
        title: "Chapter 1",
        sourceUrl: "https://ex.com/ch1.md",
      },
      "agent"
    );
    expect(res.isError).toBeFalsy();
  });

  it("surfaces the HTML teaching error per URL without failing the batch", async () => {
    vi.mocked(fetchPassageText)
      .mockRejectedValueOnce(
        new PassageFetchError(
          "This URL returned an HTML page. Fetch and extract the article text yourself, then save it with save_passages."
        )
      )
      .mockResolvedValueOnce({ text: "plain text" });
    vi.mocked(savePassage).mockResolvedValue(SNIPPET({ title: "Kept" }));
    const res = await runSavePassagesFromUrls("g", {
      urls: [{ url: "https://ex.com/article" }, { url: "https://ex.com/raw.txt" }],
    });
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toMatch(/save_passages/);
    expect(res.content[0].text).toMatch(/Kept/);
    expect(savePassage).toHaveBeenCalledTimes(1);
  });

  it("rejects a batch over 20 URLs without fetching", async () => {
    const urls = Array.from({ length: 21 }, (_, i) => ({
      url: `https://ex.com/${i}.md`,
    }));
    const res = await runSavePassagesFromUrls("g", { urls });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/20/);
    expect(fetchPassageText).not.toHaveBeenCalled();
  });

  it("consumes one rate-limit slot and blocks when exhausted", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await runSavePassagesFromUrls("g", {
      urls: [{ url: "https://ex.com/a.md" }],
    });
    expect(res.isError).toBe(true);
    expect(fetchPassageText).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// list_passages / get_passage (safe reads)
// ---------------------------------------------------------------------------

describe("runListPassages", () => {
  it("returns compact metadata WITHOUT the passage bodies", async () => {
    vi.mocked(getSnippets).mockResolvedValue([
      SNIPPET({ id: "s1", title: "One", body_markdown: "SECRET BODY BYTES" }),
    ] as never);
    const res = await runListPassages("google-abc", {});
    expect(getSnippets).toHaveBeenCalledWith("google-abc");
    expect(res.isError).toBeFalsy();
    // Bodies stay out of the agent's context — the whole point of the design.
    expect(res.content[0].text).not.toContain("SECRET BODY BYTES");
    expect(res.content[0].text).toContain("s1");
    expect(res.content[0].text).toContain("One");
  });

  it("lists archived passages for status=archived", async () => {
    vi.mocked(getArchivedSnippets).mockResolvedValue([] as never);
    await runListPassages("g", { status: "archived" });
    expect(getArchivedSnippets).toHaveBeenCalledWith("g");
    expect(getSnippets).not.toHaveBeenCalled();
  });
});

describe("runGetPassage", () => {
  it("returns the full passage body for a single id", async () => {
    vi.mocked(getSnippet).mockResolvedValue(
      SNIPPET({ id: "s1", title: "One", body_markdown: "full body here" })
    );
    const res = await runGetPassage("google-abc", { id: "s1" });
    expect(getSnippet).toHaveBeenCalledWith("google-abc", "s1");
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain("full body here");
  });

  it("is a tool error, not a throw, for an unknown id", async () => {
    vi.mocked(getSnippet).mockResolvedValue(null as never);
    const res = await runGetPassage("g", { id: "nope" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not found/i);
  });
});

// ---------------------------------------------------------------------------
// Lists surface
// ---------------------------------------------------------------------------

describe("runListLists", () => {
  it("returns the caller's lists with item counts", async () => {
    vi.mocked(getLists).mockResolvedValue([
      { id: "l1", title: "Stoics", item_count: 3 },
    ] as never);
    const res = await runListLists("google-abc");
    expect(getLists).toHaveBeenCalledWith("google-abc");
    expect(res.content[0].text).toContain("l1");
    expect(res.content[0].text).toContain("Stoics");
  });
});

describe("runCreateList", () => {
  it("creates a list and reports its id", async () => {
    vi.mocked(createList).mockResolvedValue({ id: "l9", title: "Mornings" } as never);
    const res = await runCreateList("google-abc", { title: "Mornings" });
    expect(createList).toHaveBeenCalledWith("google-abc", "Mornings");
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toContain("l9");
  });

  it("rejects an empty title as a tool error", async () => {
    const res = await runCreateList("g", { title: "   " });
    expect(res.isError).toBe(true);
    expect(createList).not.toHaveBeenCalled();
  });
});

describe("runAddPassagesToList", () => {
  it("adds every passage id to the list via the membership seam", async () => {
    const res = await runAddPassagesToList("google-abc", {
      list_id: "l1",
      passage_ids: ["s1", "s2"],
    });
    expect(addToList).toHaveBeenCalledWith("google-abc", "l1", "passage", "s1");
    expect(addToList).toHaveBeenCalledWith("google-abc", "l1", "passage", "s2");
    expect(res.isError).toBeFalsy();
    expect(res.content[0].text).toMatch(/2/);
  });

  it("is a tool error when the list does not exist", async () => {
    vi.mocked(addToList).mockRejectedValue(new Error("List not found"));
    const res = await runAddPassagesToList("g", {
      list_id: "nope",
      passage_ids: ["s1"],
    });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not found/i);
  });

  it("rejects an empty id array", async () => {
    const res = await runAddPassagesToList("g", { list_id: "l1", passage_ids: [] });
    expect(res.isError).toBe(true);
    expect(addToList).not.toHaveBeenCalled();
  });
});

describe("runRemovePassagesFromList", () => {
  it("removes every passage id from its list", async () => {
    const res = await runRemoveFromList("google-abc", { passage_ids: ["s1", "s2"] });
    expect(removeFromList).toHaveBeenCalledWith("google-abc", "passage", "s1");
    expect(removeFromList).toHaveBeenCalledWith("google-abc", "passage", "s2");
    expect(res.isError).toBeFalsy();
  });
});

// ---------------------------------------------------------------------------
// begin_import_session
// ---------------------------------------------------------------------------

describe("runBeginImportSession", () => {
  it("mints a short-lived token and returns the import endpoint + limits", async () => {
    vi.mocked(mintImportToken).mockReturnValue({
      token: "tok123",
      expiresAt: "2026-07-25T01:00:00.000Z",
    });
    const res = await runBeginImportSession("google-abc");
    expect(mintImportToken).toHaveBeenCalledWith("google-abc");
    expect(res.isError).toBeFalsy();
    const text = res.content[0].text;
    expect(text).toContain("tok123");
    expect(text).toContain("/api/agents/v1/import");
    expect(text).toContain("2026-07-25T01:00:00.000Z");
  });

  it("is rate-limited (token minting is cheap to abuse)", async () => {
    vi.mocked(rateLimit).mockReturnValue(false);
    const res = await runBeginImportSession("g");
    expect(res.isError).toBe(true);
    expect(mintImportToken).not.toHaveBeenCalled();
  });
});
