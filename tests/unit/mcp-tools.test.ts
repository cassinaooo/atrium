import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  AGENT_TOOL_NAMES,
  registerAtriumTools,
  runSavePassages,
  runSavePassagesFromUrls,
  runListCollection,
  runGetPassage,
  runListLists,
  runCreateList,
  runAddPassagesToList,
  runRemoveFromList,
  runRenameItem,
  runSetRefinedMarkdown,
  runBeginImportSession,
} from "@/lib/mcp-tools";
import { savePassage, SaveContentError } from "@/lib/save-content";
import { fetchPassageText, PassageFetchError } from "@/lib/fetch-passage-text";
import {
  getSnippets,
  getArchivedSnippets,
  getSnippet,
  updateSnippet,
} from "@/lib/snippets-db";
import { getItems, getArchivedItems } from "@/lib/db";
import {
  getLists,
  getArchivedLists,
  getList,
  getListChildren,
  createList,
  updateList,
  addToList,
  removeFromList,
} from "@/lib/lists-db";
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
  updateSnippet: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  getItems: vi.fn(),
  getArchivedItems: vi.fn(),
}));
vi.mock("@/lib/lists-db", () => ({
  getLists: vi.fn(),
  getArchivedLists: vi.fn(),
  getList: vi.fn(),
  getListChildren: vi.fn(),
  createList: vi.fn(),
  updateList: vi.fn(),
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
        "save_passages",
        "save_passages_from_urls",
        "list_collection",
        "get_passage",
        "list_lists",
        "create_list",
        "add_passages_to_list",
        "remove_passages_from_list",
        "rename_item",
        "set_refined_markdown",
        "begin_import_session",
      ].sort()
    );
  });
});

// ---------------------------------------------------------------------------
// save_passages (batch — THE save path; the redundant single-item save_passage
// was dropped: save_passages with one item is exactly equivalent)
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

  it("rethrows unexpected errors (so they surface as a real failure)", async () => {
    vi.mocked(savePassage).mockRejectedValue(new Error("db down"));
    await expect(runSavePassages("g", { passages: [{ text: "hi" }] })).rejects.toThrow(
      "db down"
    );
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
// list_collection / get_passage (safe reads)
// ---------------------------------------------------------------------------

// ~400 words → word_count 400, listen_minutes 2 at the app's 200 wpm.
const BODY_400 = Array.from({ length: 400 }, (_, i) => `w${i}`).join(" ");

const ARTICLE = {
  id: "i1",
  type: "link",
  title: "On Stoicism",
  url: "https://aeon.co/a",
  is_read: false,
  list_id: null,
} as never;

const LIST_SUMMARY = {
  id: "l1",
  title: "Stoics",
  item_count: 3,
  archival_status: "active",
} as never;

describe("runListCollection", () => {
  it("returns the Collection: typed lists + articles + un-listed passages, no bodies", async () => {
    vi.mocked(getLists).mockResolvedValue([LIST_SUMMARY] as never);
    vi.mocked(getItems).mockResolvedValue([ARTICLE] as never);
    vi.mocked(getSnippets).mockResolvedValue([
      SNIPPET({ id: "s1", title: "One", body_markdown: BODY_400 }),
    ] as never);

    const res = await runListCollection("google-abc", {});
    expect(res.isError).toBeFalsy();
    const { entries } = JSON.parse(res.content[0].text);
    const byType = Object.fromEntries(
      entries.map((e: { item_type: string }) => [e.item_type, e])
    );

    expect(byType.list).toMatchObject({ id: "l1", title: "Stoics", item_count: 3 });
    expect(byType.article).toMatchObject({
      id: "i1",
      title: "On Stoicism",
      url: "https://aeon.co/a",
      is_read: false,
    });
    expect(byType.passage).toMatchObject({
      id: "s1",
      title: "One",
      word_count: 400,
      listen_minutes: 2,
    });
    // Bodies never ride along on listings.
    expect(res.content[0].text).not.toContain("w399");
  });

  it("returns a list's children (the in-list blind-spot fix) for list_id", async () => {
    vi.mocked(getList).mockResolvedValue(LIST_SUMMARY as never);
    vi.mocked(getListChildren).mockResolvedValue({
      items: [ARTICLE],
      snippets: [SNIPPET({ id: "s9", title: "Book I", body_markdown: BODY_400 })],
    } as never);

    const res = await runListCollection("google-abc", { list_id: "l1" });
    expect(getList).toHaveBeenCalledWith("google-abc", "l1");
    expect(getListChildren).toHaveBeenCalledWith("google-abc", "l1");
    const body = JSON.parse(res.content[0].text);
    expect(body.list).toMatchObject({ id: "l1", title: "Stoics" });
    const types = body.entries.map((e: { item_type: string }) => e.item_type).sort();
    expect(types).toEqual(["article", "passage"]);
    // The Collection-level reads must NOT run for a list view.
    expect(getSnippets).not.toHaveBeenCalled();
  });

  it("404-style tool error for an unknown list", async () => {
    vi.mocked(getList).mockResolvedValue(null as never);
    const res = await runListCollection("g", { list_id: "nope" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not found/i);
  });

  it("uses the archived reads for status=archived", async () => {
    vi.mocked(getArchivedLists).mockResolvedValue([] as never);
    vi.mocked(getArchivedItems).mockResolvedValue([] as never);
    vi.mocked(getArchivedSnippets).mockResolvedValue([] as never);
    await runListCollection("g", { status: "archived" });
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
// rename_item / set_refined_markdown (safe writes)
// ---------------------------------------------------------------------------

describe("runRenameItem", () => {
  it("renames a passage via updateSnippet", async () => {
    const res = await runRenameItem("google-abc", {
      item_type: "passage",
      id: "s1",
      title: "  Better title  ",
    });
    expect(updateSnippet).toHaveBeenCalledWith("google-abc", "s1", {
      title: "Better title",
    });
    expect(res.isError).toBeFalsy();
  });

  it("renames a list via updateList", async () => {
    const res = await runRenameItem("google-abc", {
      item_type: "list",
      id: "l1",
      title: "Stoic mornings",
    });
    expect(updateList).toHaveBeenCalledWith("google-abc", "l1", {
      title: "Stoic mornings",
    });
    expect(res.isError).toBeFalsy();
  });

  it("rejects an empty title without writing", async () => {
    const res = await runRenameItem("g", { item_type: "passage", id: "s1", title: "  " });
    expect(res.isError).toBe(true);
    expect(updateSnippet).not.toHaveBeenCalled();
    expect(updateList).not.toHaveBeenCalled();
  });
});

describe("runSetRefinedMarkdown", () => {
  it("sets the refinement (body_markdown untouched) with agent provenance", async () => {
    vi.mocked(getSnippet).mockResolvedValue(SNIPPET({ id: "s1" }));
    const res = await runSetRefinedMarkdown("google-abc", {
      id: "s1",
      refined_markdown: "# Cleaned\n\nText.",
    });
    expect(updateSnippet).toHaveBeenCalledWith("google-abc", "s1", {
      refined_markdown: "# Cleaned\n\nText.",
      refined_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      refine_prompt_version: "agent",
    });
    const patch = vi.mocked(updateSnippet).mock.calls[0][2];
    expect(patch).not.toHaveProperty("body_markdown");
    expect(res.isError).toBeFalsy();
  });

  it("null reverts the refinement entirely", async () => {
    vi.mocked(getSnippet).mockResolvedValue(SNIPPET({ id: "s1" }));
    const res = await runSetRefinedMarkdown("google-abc", {
      id: "s1",
      refined_markdown: null,
    });
    expect(updateSnippet).toHaveBeenCalledWith("google-abc", "s1", {
      refined_markdown: null,
      refined_at: null,
      refine_prompt_version: null,
    });
    expect(res.isError).toBeFalsy();
  });

  it("tool error for an unknown passage, without writing", async () => {
    vi.mocked(getSnippet).mockResolvedValue(null as never);
    const res = await runSetRefinedMarkdown("g", { id: "nope", refined_markdown: "x" });
    expect(res.isError).toBe(true);
    expect(res.content[0].text).toMatch(/not found/i);
    expect(updateSnippet).not.toHaveBeenCalled();
  });

  it("rejects an empty-string refinement (use null to revert)", async () => {
    vi.mocked(getSnippet).mockResolvedValue(SNIPPET({ id: "s1" }));
    const res = await runSetRefinedMarkdown("g", { id: "s1", refined_markdown: "   " });
    expect(res.isError).toBe(true);
    expect(updateSnippet).not.toHaveBeenCalled();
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
