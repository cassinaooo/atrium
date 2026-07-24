import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/lists-db", () => ({
  getLists: vi.fn(),
  getArchivedLists: vi.fn(),
  getList: vi.fn(),
  getListChildren: vi.fn(),
  createList: vi.fn(),
  updateList: vi.fn(),
  archiveList: vi.fn(),
  unarchiveList: vi.fn(),
  deleteList: vi.fn(),
  addToList: vi.fn(),
  removeFromList: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ updateItem: vi.fn() }));
vi.mock("@/lib/snippets-db", () => ({ updateSnippet: vi.fn() }));
vi.mock("@/lib/audio-cache", () => ({ audioVersionForSnippet: vi.fn(() => "v1") }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: vi.fn(() => true) }));
vi.mock("@/lib/logger", () => ({
  logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
}));

import { auth } from "@/auth";
import {
  getLists,
  getArchivedLists,
  getList,
  getListChildren,
  createList,
  updateList,
  archiveList,
  unarchiveList,
  deleteList,
  addToList,
  removeFromList,
} from "@/lib/lists-db";
import { updateItem } from "@/lib/db";
import { updateSnippet } from "@/lib/snippets-db";
import { GET as rawListsGET, POST as rawListsPOST } from "@/app/api/lists/route";
import {
  GET as rawListGET,
  PATCH as rawListPATCH,
  DELETE as rawListDELETE,
} from "@/app/api/lists/[id]/route";
import {
  POST as rawEntriesPOST,
  DELETE as rawEntriesDELETE,
} from "@/app/api/lists/[id]/entries/route";
import { POST as rawReorderPOST } from "@/app/api/collection/reorder/route";

const CTX = { params: Promise.resolve({}) };
const ID_CTX = { params: Promise.resolve({ id: "list-1" }) };

const listsGET = (req: Request) => rawListsGET(req, CTX);
const listsPOST = (req: Request) => rawListsPOST(req, CTX);
const listGET = (req: Request) => rawListGET(req, ID_CTX);
const listPATCH = (req: Request) => rawListPATCH(req, ID_CTX);
const listDELETE = (req: Request) => rawListDELETE(req, ID_CTX);
const entriesPOST = (req: Request) => rawEntriesPOST(req, ID_CTX);
const entriesDELETE = (req: Request) => rawEntriesDELETE(req, ID_CTX);
const reorderPOST = (req: Request) => rawReorderPOST(req, CTX);

const MOCK_SESSION = { user: { id: "google-uid-abc" } };

const LIST = {
  id: "list-1",
  user_id: "u1",
  title: "Stoic mornings",
  position: 1,
  collection_position: -100,
  archival_status: "active",
  short_id: "abc1234",
  shared_by_user_id: null,
  shared_by_name: null,
  created_at: "2026-07-24T00:00:00.000Z",
  updated_at: "2026-07-24T00:00:00.000Z",
  item_count: 2,
};

function jreq(url: string, method: string, body?: unknown): Request {
  return new Request(`http://localhost:3000${url}`, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth).mockResolvedValue(MOCK_SESSION as never);
});

describe("GET /api/lists", () => {
  it("returns active lists with item counts", async () => {
    vi.mocked(getLists).mockResolvedValue([LIST] as never);
    const res = await listsGET(jreq("/api/lists", "GET"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ lists: [LIST] });
    expect(getLists).toHaveBeenCalledWith("google-uid-abc");
  });

  it("returns archived lists for ?status=archived", async () => {
    vi.mocked(getArchivedLists).mockResolvedValue([] as never);
    const res = await listsGET(jreq("/api/lists?status=archived", "GET"));
    expect(res.status).toBe(200);
    expect(getArchivedLists).toHaveBeenCalledWith("google-uid-abc");
    expect(getLists).not.toHaveBeenCalled();
  });

  it("401 when unauthenticated", async () => {
    vi.mocked(auth).mockResolvedValueOnce(null as never);
    const res = await listsGET(jreq("/api/lists", "GET"));
    expect(res.status).toBe(401);
  });
});

describe("POST /api/lists", () => {
  it("creates a list from a trimmed title", async () => {
    vi.mocked(createList).mockResolvedValue(LIST as never);
    const res = await listsPOST(jreq("/api/lists", "POST", { title: "  Stoic mornings  " }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ list: LIST });
    expect(createList).toHaveBeenCalledWith("google-uid-abc", "Stoic mornings");
  });

  it("400 on an empty title", async () => {
    const res = await listsPOST(jreq("/api/lists", "POST", { title: "   " }));
    expect(res.status).toBe(400);
    expect(createList).not.toHaveBeenCalled();
  });
});

describe("GET /api/lists/[id]", () => {
  it("returns the list and its children", async () => {
    vi.mocked(getList).mockResolvedValue(LIST as never);
    vi.mocked(getListChildren).mockResolvedValue({
      items: [{ id: "i1" }],
      snippets: [{ id: "s1", body_markdown: "x" }],
    } as never);
    const res = await listGET(jreq("/api/lists/list-1", "GET"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.list).toEqual(LIST);
    expect(body.items).toEqual([{ id: "i1" }]);
    // Snippets carry audioVersion like GET /api/snippets, so the reader overlay
    // can build play queues from a list screen the same way as from home.
    expect(body.snippets).toEqual([{ id: "s1", body_markdown: "x", audioVersion: "v1" }]);
    expect(getList).toHaveBeenCalledWith("google-uid-abc", "list-1");
  });

  it("404 on an unknown list", async () => {
    vi.mocked(getList).mockResolvedValue(null as never);
    const res = await listGET(jreq("/api/lists/list-1", "GET"));
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/lists/[id]", () => {
  it("renames the list", async () => {
    const res = await listPATCH(jreq("/api/lists/list-1", "PATCH", { title: "New name" }));
    expect(res.status).toBe(200);
    expect(updateList).toHaveBeenCalledWith("google-uid-abc", "list-1", { title: "New name" });
  });

  it("archives with cascade via archiveList", async () => {
    const res = await listPATCH(
      jreq("/api/lists/list-1", "PATCH", { archival_status: "archived" })
    );
    expect(res.status).toBe(200);
    expect(archiveList).toHaveBeenCalledWith("google-uid-abc", "list-1");
    expect(updateList).not.toHaveBeenCalled();
  });

  it("restores with cascade via unarchiveList", async () => {
    const res = await listPATCH(jreq("/api/lists/list-1", "PATCH", { archival_status: "active" }));
    expect(res.status).toBe(200);
    expect(unarchiveList).toHaveBeenCalledWith("google-uid-abc", "list-1");
  });

  it("400 on an empty rename", async () => {
    const res = await listPATCH(jreq("/api/lists/list-1", "PATCH", { title: "  " }));
    expect(res.status).toBe(400);
    expect(updateList).not.toHaveBeenCalled();
  });

  it("400 on an invalid archival_status", async () => {
    const res = await listPATCH(jreq("/api/lists/list-1", "PATCH", { archival_status: "inbox" }));
    expect(res.status).toBe(400);
  });
});

describe("DELETE /api/lists/[id]", () => {
  it("deletes the list AND its items with mode=delete-items", async () => {
    const res = await listDELETE(jreq("/api/lists/list-1?mode=delete-items", "DELETE"));
    expect(res.status).toBe(200);
    expect(deleteList).toHaveBeenCalledWith("google-uid-abc", "list-1", "delete-items");
  });

  it("releases items back with mode=release-items", async () => {
    const res = await listDELETE(jreq("/api/lists/list-1?mode=release-items", "DELETE"));
    expect(res.status).toBe(200);
    expect(deleteList).toHaveBeenCalledWith("google-uid-abc", "list-1", "release-items");
  });

  it("400 without a valid mode", async () => {
    const res = await listDELETE(jreq("/api/lists/list-1", "DELETE"));
    expect(res.status).toBe(400);
    expect(deleteList).not.toHaveBeenCalled();
  });
});

describe("POST /api/lists/[id]/entries", () => {
  it("adds a passage to the list", async () => {
    const res = await entriesPOST(
      jreq("/api/lists/list-1/entries", "POST", { type: "passage", id: "snip-1" })
    );
    expect(res.status).toBe(200);
    expect(addToList).toHaveBeenCalledWith("google-uid-abc", "list-1", "passage", "snip-1");
  });

  it("adds an article to the list", async () => {
    const res = await entriesPOST(
      jreq("/api/lists/list-1/entries", "POST", { type: "article", id: "item-1" })
    );
    expect(res.status).toBe(200);
    expect(addToList).toHaveBeenCalledWith("google-uid-abc", "list-1", "article", "item-1");
  });

  it("400 on an invalid type", async () => {
    const res = await entriesPOST(
      jreq("/api/lists/list-1/entries", "POST", { type: "list", id: "x" })
    );
    expect(res.status).toBe(400);
    expect(addToList).not.toHaveBeenCalled();
  });

  it("400 on a missing id", async () => {
    const res = await entriesPOST(jreq("/api/lists/list-1/entries", "POST", { type: "passage" }));
    expect(res.status).toBe(400);
  });
});

describe("DELETE /api/lists/[id]/entries", () => {
  it("removes a passage from the list", async () => {
    const res = await entriesDELETE(
      jreq("/api/lists/list-1/entries?type=passage&id=snip-1", "DELETE")
    );
    expect(res.status).toBe(200);
    expect(removeFromList).toHaveBeenCalledWith("google-uid-abc", "passage", "snip-1");
  });

  it("400 on an invalid type", async () => {
    const res = await entriesDELETE(jreq("/api/lists/list-1/entries?type=nope&id=x", "DELETE"));
    expect(res.status).toBe(400);
    expect(removeFromList).not.toHaveBeenCalled();
  });
});

describe("POST /api/collection/reorder with type 'list'", () => {
  it("writes the midpoint collection_position onto the list", async () => {
    const res = await reorderPOST(
      jreq("/api/collection/reorder", "POST", {
        id: "list-1",
        type: "list",
        prevPosition: -200,
        nextPosition: -100,
      })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ collection_position: -150 });
    expect(updateList).toHaveBeenCalledWith("google-uid-abc", "list-1", {
      collection_position: -150,
    });
    expect(updateItem).not.toHaveBeenCalled();
    expect(updateSnippet).not.toHaveBeenCalled();
  });
});
