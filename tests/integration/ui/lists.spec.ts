import { test, expect, supaInsert, supaGet } from "./_fixtures";

// Lists: a third Collection card type grouping Articles/Passages.
//  - The list card shows "List · {n} items" and its children are hidden from
//    Collection and Archive (only the parent list shows).
//  - "Add to List" lives in the article/passage card ⋯ menu (and the reading
//    view); adding from Collection/Archive navigates to the list screen.
//  - The list screen is a pushed detail route: same cards, no tab bar, pencil
//    FAB → rename dialog.
//  - Archive cascades to children; Delete asks delete-items vs release-items.

async function seedList(
  uid: string,
  over: Record<string, unknown> = {}
): Promise<{ id: string }> {
  const [row] = await supaInsert<{ id: string }>("lists", [
    { user_id: uid, title: "Stoic mornings", position: 1, collection_position: -100, ...over },
  ]);
  return row;
}

function snippetRow(uid: string, title: string, over: Record<string, unknown> = {}) {
  return {
    user_id: uid,
    title,
    body_markdown: `${title} body text for listening.`,
    position: 1,
    collection_position: -50,
    // Explicit so multi-row supaInserts keep UNIFORM keys — PostgREST rejects a
    // bulk insert whose rows have different column sets (silently, through the
    // error-swallowing helper).
    list_id: null,
    ...over,
  };
}

test("list card shows LIST meta and children are hidden from Collection", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [
    snippetRow(uid, "Hidden child passage", { list_id: list.id, collection_position: -10 }),
    snippetRow(uid, "Standalone passage", { collection_position: -20 }),
  ]);
  await supaInsert("items", [
    {
      user_id: uid,
      type: "link",
      title: "Hidden child article",
      url: "https://x.test/a",
      position: 1,
      collection_position: -5,
      list_id: list.id,
    },
  ]);

  await page.goto("/app/");
  const listCard = page.getByTestId("list-card");
  await expect(listCard).toBeVisible();
  await expect(listCard).toContainText("Stoic mornings");
  await expect(listCard).toContainText("List");
  await expect(listCard).toContainText("2 items");
  await expect(page.getByText("Standalone passage")).toBeVisible();
  await expect(page.getByText("Hidden child passage")).not.toBeVisible();
  await expect(page.getByText("Hidden child article")).not.toBeVisible();
});

test("archived list shows on Archive; its children stay hidden there", async ({ page, uid }) => {
  const list = await seedList(uid, { archival_status: "archived" });
  await supaInsert("snippets", [
    snippetRow(uid, "Archived child passage", { list_id: list.id, archival_status: "archived" }),
  ]);

  await page.goto("/app/archive");
  const listCard = page.getByTestId("list-card");
  await expect(listCard).toBeVisible();
  await expect(listCard).toContainText("Stoic mornings");
  await expect(page.getByText("Archived child passage")).not.toBeVisible();
});

// Recorder for "the add must not refetch the collection": GETs to the three
// list-feeding endpoints after this point are a regression (the add is a
// targeted OPTIMISTIC update — full refetches made every add flash the
// skeleton and crawl on slow connections).
function recordCollectionGets(page: import("@playwright/test").Page): string[] {
  const gets: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "GET" && /\/api\/(items|snippets|lists)(\?|$)/.test(r.url())) {
      gets.push(r.url());
    }
  });
  return gets;
}

test("Add to List from a card menu stays put; the card leaves the Collection and the count updates", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Wandering passage")]);

  await page.goto("/app/");
  await page.getByTestId("snippet-card").getByTestId("card-menu-button").click();
  await page.getByTestId("card-menu-add-to-list").click();
  await expect(page.getByTestId("list-picker")).toBeVisible();
  // The picker's own /api/lists fetch has fired by the time its rows render;
  // record from here — the ADD itself must not refetch anything.
  await expect(page.getByTestId("list-picker-item")).toBeVisible();
  const refetches = recordCollectionGets(page);
  await page.getByTestId("list-picker-item").filter({ hasText: "Stoic mornings" }).click();

  // NO redirect (bulk-adding was painful with it): the picker closes and we
  // stay on the Collection; the added card leaves the list and the list card's
  // count refreshes in place.
  await expect(page.getByTestId("list-picker")).not.toBeVisible();
  await expect(page).toHaveURL(/\/app\/?$/);
  await expect(page.getByText("Wandering passage")).not.toBeVisible();
  await expect(page.getByTestId("list-card")).toContainText("1 item");

  await expect
    .poll(async () => {
      const rows = await supaGet<{ list_id: string | null }>(
        "snippets",
        `user_id=eq.${uid}&select=list_id`
      );
      return rows[0]?.list_id;
    })
    .toBe(list.id);

  // Optimistic update, not a reload: zero collection GETs after the add.
  expect(refetches).toEqual([]);
});

test("bulk add: two cards into the same list back-to-back without leaving Home", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [
    snippetRow(uid, "First of a batch", { collection_position: -50 }),
    snippetRow(uid, "Second of a batch", { position: 2, collection_position: -40 }),
  ]);

  await page.goto("/app/");
  for (const title of ["First of a batch", "Second of a batch"]) {
    const card = page.getByTestId("snippet-card").filter({ hasText: title });
    await card.getByTestId("card-menu-button").click();
    await page.getByTestId("card-menu-add-to-list").click();
    await expect(page.getByTestId("list-picker-item")).toBeVisible();
    const refetches = recordCollectionGets(page);
    await page.getByTestId("list-picker-item").filter({ hasText: "Stoic mornings" }).click();
    await expect(page.getByTestId("list-picker")).not.toBeVisible();
    await expect(card).not.toBeVisible();
    expect(refetches.filter((u) => !u.includes("/api/lists"))).toEqual([]);
  }

  await expect(page).toHaveURL(/\/app\/?$/);
  await expect(page.getByTestId("list-card")).toContainText("2 items");
  const rows = await supaGet<{ list_id: string | null }>(
    "snippets",
    `user_id=eq.${uid}&select=list_id`
  );
  expect(rows.map((r) => r.list_id)).toEqual([list.id, list.id]);
});

test("New list… in the picker creates the list and adds the item, staying on Home", async ({ page, uid }) => {
  await supaInsert("snippets", [snippetRow(uid, "Founding passage")]);

  await page.goto("/app/");
  await page.getByTestId("snippet-card").getByTestId("card-menu-button").click();
  await page.getByTestId("card-menu-add-to-list").click();
  await page.getByTestId("list-picker-new").click();
  await page.getByTestId("list-picker-new-name").click();
  await page.keyboard.type("Fresh reads");
  const refetches = recordCollectionGets(page);
  await page.getByTestId("list-picker-new-save").click();

  // Stays on Home; the fresh list's card appears (top of the Collection) and
  // the added passage's own card is gone — all optimistically (create + add
  // are POSTs; no collection GET refires).
  await expect(page.getByTestId("list-picker")).not.toBeVisible();
  await expect(page).toHaveURL(/\/app\/?$/);
  await expect(page.getByTestId("list-card")).toContainText("Fresh reads");
  await expect(page.getByTestId("list-card")).toContainText("1 item");
  await expect(page.getByTestId("snippet-card")).not.toBeVisible();
  expect(refetches).toEqual([]);

  const lists = await supaGet<{ id: string; title: string }>(
    "lists",
    `user_id=eq.${uid}&select=id,title`
  );
  expect(lists).toHaveLength(1);
  expect(lists[0].title).toBe("Fresh reads");
  const snips = await supaGet<{ list_id: string | null }>(
    "snippets",
    `user_id=eq.${uid}&select=list_id`
  );
  expect(snips[0].list_id).toBe(lists[0].id);
});

test("list screen: masthead title, no tab bar, rename via pencil", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Child passage", { list_id: list.id })]);

  await page.goto(`/app/lists/${list.id}`);
  await expect(page.getByText("Child passage")).toBeVisible();
  // Masthead: "Atrium · {list title}"; detail screen → no bottom tab bar.
  await expect(page.locator(".masthead")).toContainText("Stoic mornings");
  await expect(page.getByTestId("tab-active")).not.toBeVisible();

  await page.getByTestId("list-edit-fab").click();
  const dialog = page.getByTestId("list-rename-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId("list-rename-input").fill("");
  await page.getByTestId("list-rename-input").click();
  await page.keyboard.type("Evening walks");
  await page.getByTestId("list-rename-save").click();

  await expect(page.locator(".masthead")).toContainText("Evening walks");
  await expect
    .poll(async () => {
      const rows = await supaGet<{ title: string }>("lists", `id=eq.${list.id}&select=title`);
      return rows[0]?.title;
    })
    .toBe("Evening walks");
});

test("rename Cancel leaves the title untouched", async ({ page, uid }) => {
  const list = await seedList(uid);
  await page.goto(`/app/lists/${list.id}`);
  await page.getByTestId("list-edit-fab").click();
  await page.getByTestId("list-rename-input").click();
  await page.keyboard.type(" changed");
  await page.getByTestId("list-rename-cancel").click();
  await expect(page.getByTestId("list-rename-dialog")).not.toBeVisible();
  await expect(page.locator(".masthead")).toContainText("Stoic mornings");
  const rows = await supaGet<{ title: string }>("lists", `id=eq.${list.id}&select=title`);
  expect(rows[0].title).toBe("Stoic mornings");
});

test("in-list card menu offers Remove from List (no Archive/Delete); removing returns it to the Collection", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Escapee passage", { list_id: list.id })]);

  await page.goto(`/app/lists/${list.id}`);
  await page.getByTestId("snippet-card").getByTestId("card-menu-button").click();
  await expect(page.getByTestId("card-menu-remove-from-list")).toBeVisible();
  await expect(page.getByTestId("card-menu-archive")).not.toBeVisible();
  await expect(page.getByTestId("card-menu-delete")).not.toBeVisible();
  await page.getByTestId("card-menu-remove-from-list").click();

  await expect(page.getByText("Escapee passage")).not.toBeVisible();
  await expect
    .poll(async () => {
      const rows = await supaGet<{ list_id: string | null; archival_status: string }>(
        "snippets",
        `user_id=eq.${uid}&select=list_id,archival_status`
      );
      return rows[0] && `${rows[0].list_id}:${rows[0].archival_status}`;
    })
    .toBe("null:active");

  await page.goto("/app/");
  await expect(page.getByText("Escapee passage")).toBeVisible();
});

test("archiving a list cascades to its children", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Cascade passage", { list_id: list.id })]);

  await page.goto("/app/");
  await page.getByTestId("list-card").getByTestId("card-menu-button").click();
  await page.getByTestId("card-menu-archive").click();
  await expect(page.getByTestId("list-card")).not.toBeVisible();

  await expect
    .poll(async () => {
      const [l] = await supaGet<{ archival_status: string }>(
        "lists",
        `id=eq.${list.id}&select=archival_status`
      );
      const [s] = await supaGet<{ archival_status: string }>(
        "snippets",
        `user_id=eq.${uid}&select=archival_status`
      );
      return `${l?.archival_status}:${s?.archival_status}`;
    })
    .toBe("archived:archived");

  await page.goto("/app/archive");
  await expect(page.getByTestId("list-card")).toBeVisible();
  await expect(page.getByText("Cascade passage")).not.toBeVisible();
});

test("deleting a list can return its items to the Collection", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Survivor passage", { list_id: list.id })]);

  await page.goto("/app/");
  await page.getByTestId("list-card").getByTestId("card-menu-button").click();
  await page.getByTestId("card-menu-delete").click();
  const dialog = page.getByTestId("list-delete-dialog");
  await expect(dialog).toBeVisible();
  await page.getByTestId("list-delete-release-items").click();

  await expect(page.getByTestId("list-card")).not.toBeVisible();
  await expect(page.getByText("Survivor passage")).toBeVisible();

  await expect
    .poll(async () => {
      const [l] = await supaGet<{ archival_status: string }>(
        "lists",
        `id=eq.${list.id}&select=archival_status`
      );
      const [s] = await supaGet<{ list_id: string | null; archival_status: string }>(
        "snippets",
        `user_id=eq.${uid}&select=list_id,archival_status`
      );
      return `${l?.archival_status}:${s?.list_id}:${s?.archival_status}`;
    })
    .toBe("deleted:null:active");
});

test("deleting a list can delete its items too", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Doomed passage", { list_id: list.id })]);

  await page.goto("/app/");
  await page.getByTestId("list-card").getByTestId("card-menu-button").click();
  await page.getByTestId("card-menu-delete").click();
  await page.getByTestId("list-delete-items").click();

  await expect(page.getByTestId("list-card")).not.toBeVisible();

  await expect
    .poll(async () => {
      const [l] = await supaGet<{ archival_status: string }>(
        "lists",
        `id=eq.${list.id}&select=archival_status`
      );
      const [s] = await supaGet<{ archival_status: string }>(
        "snippets",
        `user_id=eq.${uid}&select=archival_status`
      );
      return `${l?.archival_status}:${s?.archival_status}`;
    })
    .toBe("deleted:deleted");
});

test("reading view: Add to list button, space-between icon row, add stays on the passage", async ({ page, uid }) => {
  await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Readable passage")]);

  await page.goto("/app/");
  await page.getByTestId("snippet-card-link").click();
  const listBtn = page.getByTestId("snippet-list-button");
  await expect(listBtn).toBeVisible();
  await expect(listBtn).toHaveAttribute("aria-label", "Add to list");

  // The secondary icon row distributes space-between (was left-aligned).
  const row = page.getByTestId("read-icon-row");
  await expect(row).toHaveCSS("justify-content", "space-between");

  await listBtn.click();
  await page.getByTestId("list-picker-item").filter({ hasText: "Stoic mornings" }).click();
  await expect(page.getByTestId("list-picker")).not.toBeVisible();

  // Triggered from the passage screen: no navigation away.
  await expect(page).toHaveURL(/\/app\/passages\//);

  await expect
    .poll(async () => {
      const rows = await supaGet<{ list_id: string | null }>(
        "snippets",
        `user_id=eq.${uid}&select=list_id`
      );
      return rows[0]?.list_id;
    })
    .not.toBeNull();
});

// ——— Sharing a list (cascades to children by design) ———

// Shared RECIPIENT account every worker can send to (same account sharing.spec
// uses — insert is idempotent, all assertions stay scoped to the worker's uid).
let _aliceId: Promise<string> | undefined;
function aliceUserId(): Promise<string> {
  return (_aliceId ??= (async () => {
    await supaInsert("users", [
      { google_id: "sender-alice", email: "alice@example.com", name: "Alice Smith" },
    ]).catch(() => {});
    const rows = await supaGet<{ id: string }>("users", "google_id=eq.sender-alice&select=id");
    return rows[0].id;
  })());
}

test("sharing a list snapshots the list AND its children in order", async ({ page, uid }) => {
  await aliceUserId();
  const list = await seedList(uid);
  await supaInsert("snippets", [
    snippetRow(uid, "List child passage", { list_id: list.id, collection_position: -10 }),
  ]);
  await supaInsert("items", [
    {
      user_id: uid,
      type: "link",
      title: "List child article",
      url: "https://x.test/child",
      position: 1,
      collection_position: -5,
      list_id: list.id,
    },
  ]);

  await page.goto("/app/");
  const card = page.getByTestId("list-card");
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId("card-menu-share").click();
  await expect(page.locator('[data-testid="share-sheet"]')).toBeVisible();

  await page.fill('[data-testid="share-email-input"]', "alice@example.com");
  await page.click('[data-testid="share-continue"]');
  await expect(page.locator('[data-testid="share-confirm-name"]')).toContainText("Alice Smith", {
    timeout: 20_000,
  });
  const created = page.waitForResponse(
    (r) => r.url().endsWith("/app/api/shares") && r.request().method() === "POST" && r.ok(),
    { timeout: 10_000 }
  );
  await page.click('[data-testid="share-submit"]');
  await created;

  const shares = await supaGet<{
    item_type: string;
    status: string;
    payload: { title: string; children: { kind: string; payload: { title: string } }[] };
  }>("shares", `sender_user_id=eq.${uid}&select=item_type,status,payload`);
  expect(shares).toHaveLength(1);
  expect(shares[0].item_type).toBe("list");
  expect(shares[0].status).toBe("received");
  expect(shares[0].payload.title).toBe("Stoic mornings");
  // Children snapshot in display order (collection_position asc: -10 before -5).
  expect(shares[0].payload.children.map((c) => c.kind)).toEqual(["snippet", "link"]);
  expect(shares[0].payload.children[0].payload.title).toBe("List child passage");
  expect(shares[0].payload.children[1].payload.title).toBe("List child article");
});

const GIFT_LIST_PAYLOAD = {
  title: "Gift List",
  children: [
    {
      kind: "snippet",
      payload: {
        title: "Gift passage",
        body_markdown: "gift passage body",
        speech_text: null,
        refined_markdown: null,
        refine_prompt_version: null,
        raw_html: null,
        source_url: null,
      },
    },
    {
      kind: "link",
      payload: {
        title: "Gift article",
        url: "https://example.com/gift",
        cover_url: null,
        excerpt: null,
        content_html: null,
      },
    },
  ],
};

async function seedReceivedListShare(uid: string) {
  const sid = await aliceUserId();
  await supaInsert("shares", [
    {
      sender_user_id: sid,
      sender_name: "Alice Smith",
      recipient_email: "test@test.com",
      recipient_user_id: uid,
      item_type: "list",
      payload: GIFT_LIST_PAYLOAD,
      status: "received",
    },
  ]);
}

test("a received list share is ONE inbox card; Save materializes the whole list", async ({ page, uid }) => {
  await seedReceivedListShare(uid);

  await page.goto("/app/inbox");
  const card = page.getByTestId("list-card");
  await expect(card).toBeVisible({ timeout: 10_000 });
  await expect(card).toContainText("Gift List");
  await expect(card).toContainText("from Alice");
  // The children never show as their own inbox cards.
  await expect(page.getByTestId("snippet-card")).toHaveCount(0);
  await expect(page.getByTestId("item-card")).toHaveCount(0);

  await card.getByTestId("card-menu-button").click();
  await card.getByTestId("card-menu-accept").click();
  await expect(card).not.toBeVisible();

  await expect
    .poll(async () => {
      const [l] = await supaGet<{ id: string; archival_status: string }>(
        "lists",
        `user_id=eq.${uid}&select=id,archival_status`
      );
      if (!l) return null;
      const children = await supaGet<{ archival_status: string; list_id: string | null }>(
        "snippets",
        `user_id=eq.${uid}&select=archival_status,list_id`
      );
      return `${l.archival_status}:${children[0]?.archival_status}:${children[0]?.list_id === l.id}`;
    })
    .toBe("active:active:true");

  // The saved list shows on home; its children stay hidden behind the card.
  await page.goto("/app/");
  await expect(page.getByTestId("list-card")).toContainText("Gift List");
  await expect(page.getByTestId("list-card")).toContainText("2 items");
  await expect(page.getByText("Gift passage")).not.toBeVisible();
});

test("dismissing a received list share discards it and its children", async ({ page, uid }) => {
  await seedReceivedListShare(uid);

  await page.goto("/app/inbox");
  const card = page.getByTestId("list-card");
  await expect(card).toBeVisible({ timeout: 10_000 });
  await card.getByTestId("card-menu-button").click();
  await card.getByTestId("card-menu-reject").click();
  // Dismiss is confirm-gated (discards a one-time copy).
  await page.getByTestId("confirm-dialog-confirm").click();
  await expect(card).not.toBeVisible();

  await expect
    .poll(async () => {
      const [l] = await supaGet<{ archival_status: string }>(
        "lists",
        `user_id=eq.${uid}&select=archival_status`
      );
      const [s] = await supaGet<{ archival_status: string }>(
        "snippets",
        `user_id=eq.${uid}&select=archival_status`
      );
      const [share] = await supaGet<{ status: string }>(
        "shares",
        `recipient_user_id=eq.${uid}&select=status`
      );
      return `${l?.archival_status}:${s?.archival_status}:${share?.status}`;
    })
    .toBe("deleted:deleted:rejected");
});

test("reading view of an in-list passage: Remove from list; no Archive/Delete", async ({ page, uid }) => {
  const list = await seedList(uid);
  await supaInsert("snippets", [snippetRow(uid, "Nested passage", { list_id: list.id })]);

  await page.goto(`/app/lists/${list.id}`);
  await page.getByTestId("snippet-card-link").click();

  const listBtn = page.getByTestId("snippet-list-button");
  await expect(listBtn).toBeVisible();
  await expect(listBtn).toHaveAttribute("aria-label", "Remove from list");
  await expect(page.getByTestId("snippet-archive")).not.toBeVisible();
  await expect(page.getByTestId("snippet-delete")).not.toBeVisible();
});
