import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so the test process can reach the local Supabase REST API.
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

function supaHeaders() {
  return { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };
}
async function supaGet(table: string, qs: string) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { headers: supaHeaders() });
  return r.json();
}
async function supaDelete(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers: supaHeaders() });
}
async function supaInsert(table: string, rows: object[]): Promise<unknown[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...supaHeaders(), Prefer: "return=representation" },
    body: JSON.stringify(rows),
  });
  return r.json();
}

async function userId(): Promise<string> {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) {
    throw new Error(
      "test-user not found — run: supabase db query \"INSERT INTO users (google_id, email, name) VALUES ('test-user','test@test.com','Test') ON CONFLICT (google_id) DO NOTHING\" --local"
    );
  }
  return users[0].id;
}

async function clearSnippets(uid: string) {
  await supaDelete("snippets", `user_id=eq.${uid}`);
  await supaDelete("snippet_drafts", `user_id=eq.${uid}`);
}

test.describe.configure({ mode: "serial" });

test.describe("Snippets", () => {
  let uid: string;

  test.beforeAll(async () => {
    uid = await userId();
  });

  test.beforeEach(async () => {
    // First hit to each App Router route triggers an on-demand dev compile
    // (3-5s each); a single flow can touch several routes, so widen the budget.
    test.setTimeout(90_000);
    await clearSnippets(uid);
  });

  // Shared-DB hygiene: don't leave archived snippets behind for sibling specs.
  test.afterAll(async () => {
    await clearSnippets(uid);
  });

  test("create a snippet via the editor, then see it in the list and viewer", async ({ page }) => {
    await page.goto("/snippets");
    await page.getByTestId("new-snippet-fab").click();
    // Dev server lazy-compiles /snippets/new on first hit — wait on the editor.
    await expect(page.getByTestId("snippet-body-input")).toBeVisible({ timeout: 20_000 });

    await page.getByTestId("snippet-body-input").fill("My first snippet\n\nWith a second paragraph.");
    // Title auto-suggests from the first line.
    await expect(page.getByTestId("snippet-title-input")).toHaveValue("My first snippet");

    await page.getByTestId("snippet-save").click();

    // Lands on the viewer.
    await expect(page.getByTestId("snippet-rendered")).toContainText("With a second paragraph.", {
      timeout: 20_000,
    });
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/);

    // And appears as a card in the list.
    await page.goto("/snippets");
    const card = page.getByTestId("snippet-card").first();
    await expect(card).toContainText("My first snippet");
    await expect(card).toContainText("min listen");
  });

  test("viewer segmented control switches between rendered, markdown and raw HTML", async ({ page }) => {
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Toggle me",
        body_markdown: "# Heading\n\n**bold** text",
        raw_html: "<h1>Heading</h1><p><strong>bold</strong> text</p>",
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto(`/snippets/${snip.id}`);

    // Rendered: real HTML element.
    await expect(page.locator('[data-testid="snippet-rendered"] strong')).toHaveText("bold", {
      timeout: 20_000,
    });

    // Markdown source.
    await page.getByTestId("view-markdown").click();
    await expect(page.getByTestId("snippet-markdown")).toContainText("**bold**");

    // Raw HTML — shown as escaped text, NOT rendered (no real <strong> element).
    await page.getByTestId("view-html").click();
    await expect(page.getByTestId("snippet-html")).toContainText("<strong>bold</strong>");
    await expect(page.locator('[data-testid="snippet-html"] strong')).toHaveCount(0);
  });

  test("pasting rich HTML is converted to markdown and keeps the raw HTML archive", async ({ page }) => {
    await page.goto("/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await body.click();

    await page.evaluate(() => {
      const ta = document.querySelector('[data-testid="snippet-body-input"]') as HTMLTextAreaElement;
      ta.focus();
      const dt = new DataTransfer();
      dt.setData("text/html", "<p><strong>Bold</strong> and <em>italic</em> and <a href=\"https://e.com\">link</a></p>");
      dt.setData("text/plain", "Bold and italic and link");
      ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });

    await expect(body).toHaveValue(/\*\*Bold\*\* and \*italic\* and \[link\]\(https:\/\/e\.com\)/);

    await page.getByTestId("snippet-save").click();
    // Wait on the viewer loading (cold dev compile of the POST + view route).
    await expect(page.getByTestId("view-html")).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/);

    // The raw HTML archive survived the round-trip.
    await page.getByTestId("view-html").click();
    await expect(page.getByTestId("snippet-html")).toContainText("<strong>Bold</strong>");
  });

  test("the markdown editor shows live syntax highlighting", async ({ page }) => {
    await page.goto("/snippets/new");
    await page.getByTestId("snippet-body-input").fill("# Heading\n\n**bold** and a [link](https://e.com)");

    // Prism tokenises the markdown into coloured spans in the overlay.
    const highlight = page.getByTestId("snippet-md-highlight");
    await expect(highlight.locator(".token.title")).toBeVisible();
    await expect(highlight.locator(".token.bold").first()).toBeVisible();
    await expect(highlight.locator(".token.url").first()).toBeVisible();
  });

  test("the Preview tab renders the markdown being edited", async ({ page }) => {
    await page.goto("/snippets/new");
    await page.getByTestId("snippet-body-input").fill("# Live Heading\n\n**bolded** preview");

    await page.getByTestId("format-preview").click();

    const preview = page.getByTestId("snippet-preview");
    await expect(preview.locator("h1")).toHaveText("Live Heading");
    await expect(preview.locator("strong")).toHaveText("bolded");

    // Editing again updates the preview after switching back and forth.
    await page.getByTestId("format-markdown").click();
    await page.getByTestId("snippet-body-input").fill("## Changed");
    await page.getByTestId("format-preview").click();
    await expect(preview.locator("h2")).toHaveText("Changed");
  });

  test("share-target draft pre-fills the new-snippet editor", async ({ page }) => {
    const [draft] = (await supaInsert("snippet_drafts", [
      {
        user_id: uid,
        body_markdown: "Shared highlighted passage.",
        source_url: "https://example.com/article",
      },
    ])) as { id: string }[];

    await page.goto(`/snippets/new?draft=${draft.id}`);

    // Cold-compile of /snippets/new + the draft API under full-suite load can
    // exceed the default 5s before the prefill effect resolves.
    await expect(page.getByTestId("snippet-body-input")).toHaveValue(
      "Shared highlighted passage.",
      { timeout: 20_000 }
    );
    await expect(page.getByText("https://example.com/article")).toBeVisible();

    // Draft is single-use: consumed on load, so a reload no longer prefills.
    const remaining = await supaGet("snippet_drafts", `id=eq.${draft.id}&select=id`);
    expect(remaining).toHaveLength(0);
  });

  test("share-target POST replies 303 (POST->GET) so the PWA doesn't crash on launch", async ({ page }) => {
    // The installed-PWA crash was a 307 redirect re-POSTing to a GET-only page.
    // Verify the real server now answers with 303 See Other + a GET destination.
    const textShare = await page.request.post("/api/share", {
      form: { text: "A shared thought to keep." },
      maxRedirects: 0,
    });
    expect(textShare.status()).toBe(303);
    expect(textShare.headers()["location"]).toContain("/snippets/new");

    const emptyShare = await page.request.post("/api/share", {
      form: {},
      maxRedirects: 0,
    });
    expect(emptyShare.status()).toBe(303);
  });

  test("archiving a snippet moves it to the Archive tab, distinguishable by its stats footer", async ({ page }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Archive me", body_markdown: "body to archive", position: 1 },
    ])) as { id: string }[];

    await page.goto(`/snippets/${snip.id}`);
    await expect(page.getByTestId("snippet-archive")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-archive").click();
    await expect(page).toHaveURL(/\/snippets$/, { timeout: 20_000 });

    // No longer in the active list.
    await expect(page.getByText("Archive me")).toHaveCount(0);

    // Present in the Archive tab. Type badges were dropped (type is inferrable):
    // a snippet card surfaces a word-count / listen-time footer instead.
    await page.goto("/archive");
    const card = page.getByTestId("snippet-card").filter({ hasText: "Archive me" });
    await expect(card).toBeVisible({ timeout: 20_000 }); // first /archive hit cold-compiles
    await expect(card).toContainText("min listen");
    await expect(card).not.toContainText("Snippet");
  });

  test("archive is one combined stack — most-recently-archived first, types interleaved", async ({ page }) => {
    // This test also seeds items, which beforeEach doesn't clear — manage them
    // here and clean up after so sibling item specs aren't polluted.
    await supaDelete("items", `user_id=eq.${uid}`);
    // updated_at is respected on INSERT (the set_updated_at trigger only fires
    // on UPDATE), so we can pin archive recency with distinct timestamps that
    // interleave the two types: link, snippet, link, snippet (newest -> oldest).
    await supaInsert("items", [
      { user_id: uid, type: "link", title: "Link 1st", url: "https://e.com/1", position: 1, is_read: false, archival_status: "archived", updated_at: "2026-04-01T00:00:00Z" },
      { user_id: uid, type: "link", title: "Link 3rd", url: "https://e.com/3", position: 2, is_read: false, archival_status: "archived", updated_at: "2026-02-01T00:00:00Z" },
    ]);
    await supaInsert("snippets", [
      { user_id: uid, title: "Snippet 2nd", body_markdown: "a", position: 1, archival_status: "archived", updated_at: "2026-03-01T00:00:00Z" },
      { user_id: uid, title: "Snippet 4th", body_markdown: "b", position: 2, archival_status: "archived", updated_at: "2026-01-01T00:00:00Z" },
    ]);

    try {
      await page.goto("/archive");
      const cards = page.locator('[data-testid="item-card"], [data-testid="snippet-card"]');
      await expect(cards.first()).toBeVisible({ timeout: 20_000 });
      await expect(cards).toHaveCount(4);

      const order = (await cards.allTextContents()).map((t) =>
        t.includes("Link 1st") ? "L1"
        : t.includes("Snippet 2nd") ? "S2"
        : t.includes("Link 3rd") ? "L3"
        : t.includes("Snippet 4th") ? "S4" : "?"
      );
      // Interleaved purely by archive recency (NOT grouped by type).
      expect(order).toEqual(["L1", "S2", "L3", "S4"]);
    } finally {
      await supaDelete("items", `user_id=eq.${uid}`);
    }
  });

  test("tapping an archived snippet opens its reading view", async ({ page }) => {
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Archived readable",
        body_markdown: "# Archived readable\n\nStill **viewable** from archive.",
        archival_status: "archived",
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto("/archive");
    await page
      .getByTestId("snippet-card")
      .filter({ hasText: "Archived readable" })
      .getByTestId("snippet-card-link")
      .click();

    // Must reach the reading view (the prod bug was this navigation crashing).
    await expect(page.getByTestId("snippet-rendered")).toContainText("Still", {
      timeout: 20_000,
    });
    await expect(page).toHaveURL(new RegExp(`/snippets/${snip.id}$`));
  });
});
