import { test, expect, supaInsert, supaGet } from "./_fixtures";
import type { Page } from "@playwright/test";

// The textarea shows DECORATED text (▪ + a non-breaking presentation space at
// sentence starts, ¶ at paragraph ends); these helpers work in CANONICAL
// (decoration-free) coords so the assertions read naturally. The strip pattern
// mirrors the app's: a ▪ plus its optional trailing NBSP, or a ¶.

// Set the caret/selection by CANONICAL offset (mapped onto the decorated DOM).
async function setCaret(page: Page, start: number, end = start) {
  await page.evaluate(
    ([cs, ce]) => {
      const el = document.querySelector('[data-testid="snippet-body-input"]') as HTMLTextAreaElement;
      const v = el.value;
      const deco = (i: number) =>
        v[i] === "▪" || v[i] === "¶" || (v[i] === " " && v[i - 1] === "▪");
      const toDec = (c: number) => {
        let canon = 0;
        let d = 0;
        for (; d < v.length && canon < c; d++) if (!deco(d)) canon++;
        while (d < v.length && deco(d)) d++; // land AFTER any inserted markers
        return d;
      };
      el.focus();
      el.setSelectionRange(toDec(cs), toDec(ce));
      el.dispatchEvent(new Event("select", { bubbles: true }));
    },
    [start, end]
  );
}

// Caret/selection in CANONICAL coords (decoration before the offset doesn't count).
async function selection(page: Page): Promise<{ start: number; end: number }> {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="snippet-body-input"]') as HTMLTextAreaElement;
    const strip = (s: string) => s.replace(/▪ ?|¶/g, "");
    return {
      start: strip(el.value.slice(0, el.selectionStart)).length,
      end: strip(el.value.slice(0, el.selectionEnd)).length,
    };
  });
}

// The textarea's CANONICAL value (presentation decoration stripped).
async function bodyValue(page: Page): Promise<string> {
  return page.evaluate(() =>
    (document.querySelector('[data-testid="snippet-body-input"]') as HTMLTextAreaElement).value.replace(
      /▪ ?|¶/g,
      ""
    )
  );
}

// Per-worker isolation (see _fixtures.ts): the `uid` fixture gives each test its own
// user with a clean slate before/after, so empty-list and combined-archive-order
// assertions are valid and no delete-all / serial mode is needed.
test.describe("Snippets", () => {
  test.beforeEach(async ({ uid }) => {
    // First hit to each App Router route triggers an on-demand dev compile
    // (3-5s each); a single flow can touch several routes, so widen the budget.
    test.setTimeout(90_000);
    void uid; // requesting `uid` here guarantees every test starts from a clean slate
  });

  test("create a snippet via the editor, then see it in the list and viewer", async ({ page }) => {
    await page.goto("/app/snippets");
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
    await page.goto("/app/snippets");
    const card = page.getByTestId("snippet-card").first();
    await expect(card).toContainText("My first snippet");
    await expect(card).toContainText("min listen");
  });

  test("the viewer renders the snippet and has no Markdown/Raw-HTML view tabs", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Toggle me",
        body_markdown: "# Heading\n\n**bold** text",
        raw_html: "<h1>Heading</h1><p><strong>bold</strong> text</p>",
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto(`/app/snippets/${snip.id}`);

    // Rendered: real HTML element.
    await expect(page.locator('[data-testid="snippet-rendered"] strong')).toHaveText("bold", {
      timeout: 20_000,
    });

    // The view-mode toggle was removed from the viewer — those representations
    // live only in the editor now.
    await expect(page.getByTestId("view-markdown")).toHaveCount(0);
    await expect(page.getByTestId("view-html")).toHaveCount(0);
  });

  test("the reading view shows the bronze break markers (▪ sentences, ¶ paragraphs)", async ({ page, uid }) => {
    // Sentences padded to clear the chunk floor so each is its own highlightable
    // chunk (markers sit between chunk spans, like the highlight).
    const pad = "with plenty of additional padding words inserted here to comfortably clear the chunk floor";
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Marked reading",
        body_markdown: `Alpha ${pad}. Beta ${pad}.\n\nGamma ${pad}.`,
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto(`/app/snippets/${snip.id}`);
    const rendered = page.getByTestId("snippet-rendered");
    await expect(rendered).toContainText("Beta", { timeout: 20_000 });

    // Markers are injected post-mount by the sentence wrapper: a ▪ between the two
    // chunks of paragraph 1, a ¶ at each paragraph's end.
    await expect(rendered.locator(".reader-mark").first()).toBeVisible();
    await expect(rendered.getByText("▪", { exact: true }).first()).toBeVisible();
    await expect(rendered.getByText("¶", { exact: true }).first()).toBeVisible();
    // Decorative only: not part of any spoken/tappable sentence span.
    await expect(rendered.locator(".reader-mark[data-sentence]")).toHaveCount(0);
  });

  test("pasting rich HTML is converted to markdown and keeps the raw HTML archive", async ({ page, uid }) => {
    await page.goto("/app/snippets/new");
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
    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/);

    // The raw HTML archive survived the round-trip. The viewer no longer
    // surfaces it (that's an editor-only representation), so verify via the DB.
    const rows = (await supaGet(
      "snippets",
      `user_id=eq.${uid}&order=created_at.desc&limit=1&select=raw_html`
    )) as { raw_html: string }[];
    expect(rows[0].raw_html).toContain("<strong>Bold</strong>");
  });

  test("break markers render in bronze in the backdrop and are stripped from saved content", async ({ page, uid }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.fill("One. Two.\n\nThree.");

    // The backdrop paints ▪ (sentence) and ¶ (paragraph) markers in bronze spans.
    const backdrop = page.getByTestId("editor-backdrop");
    await expect(backdrop.locator(".editor-mark")).not.toHaveCount(0);
    await expect(backdrop).toContainText("▪");
    await expect(backdrop).toContainText("¶");
    // They're real (selectable) characters in the textarea value...
    await expect(body).toHaveValue(/▪/);
    // ...but presentation-only: the saved snippet is clean canonical text.
    await page.getByTestId("snippet-save").click();
    await expect(page.getByTestId("snippet-rendered")).toContainText("Three.", { timeout: 20_000 });
    const rows = (await supaGet(
      "snippets",
      `user_id=eq.${uid}&order=created_at.desc&limit=1&select=body_markdown`
    )) as { body_markdown: string }[];
    expect(rows[0].body_markdown).toBe("One. Two.\n\nThree.");
    expect(rows[0].body_markdown).not.toMatch(/[▪¶]/);
  });

  test("backspacing a sentence marker deletes the preceding character (and the caret follows)", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.fill("One. Two."); // decorated: "One. ▪ Two."
    await body.click();

    // Caret just before "Two" (canonical offset 5), i.e. right after the marker.
    await setCaret(page, 5);
    await page.keyboard.press("Backspace");

    // Deletes the preceding canonical char (the space), NOT the presentation
    // marker — and the caret lands there rather than jumping to the end.
    await expect.poll(() => bodyValue(page)).toBe("One.Two.");
    expect(await selection(page)).toEqual({ start: 4, end: 4 });
  });

  test("backspacing a paragraph marker collapses the paragraph break (deletes the following whitespace)", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.fill("A. B.\n\nC."); // decorated: "A. ▪ B.¶\n\nC.¶"
    await body.click();

    // Caret right after the first paragraph's ¶ (canonical offset 5).
    await setCaret(page, 5);
    await page.keyboard.press("Backspace");

    // The blank-line break is removed, merging the paragraphs.
    await expect.poll(() => bodyValue(page)).toBe("A. B.C.");
  });

  test("the editor action dock appears when the body is engaged", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });

    // Hidden until the cursor is engaged.
    await expect(page.getByTestId("editor-dock")).toHaveCount(0);
    await body.click();
    await expect(page.getByTestId("editor-dock")).toBeVisible();
    // Two rows of six: edit actions + navigation.
    for (const id of ["dock-copy", "dock-cut", "dock-delete", "dock-paste", "dock-undo", "dock-redo"]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
    for (const id of ["dock-next-sentence", "dock-prev-sentence", "dock-next-paragraph", "dock-prev-paragraph", "dock-first", "dock-last"]) {
      await expect(page.getByTestId(id)).toBeVisible();
    }
  });

  test("dock delete-sentence removes the sentence under the caret, and undo/redo round-trips it", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.fill("One. Two. Three.");
    await body.click();

    // Caret inside "Two." (offset 6), with nothing selected.
    await setCaret(page, 6);
    await page.getByTestId("dock-delete").click();
    await expect.poll(() => bodyValue(page)).toBe("One. Three.");

    // Content undo is the must-have: it restores the deleted sentence.
    await page.getByTestId("dock-undo").click();
    await expect.poll(() => bodyValue(page)).toBe("One. Two. Three.");

    await page.getByTestId("dock-redo").click();
    await expect.poll(() => bodyValue(page)).toBe("One. Three.");
  });

  test("dock cut removes the current sentence (and undo restores it)", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.fill("Alpha. Beta. Gamma.");
    await body.click();
    await setCaret(page, 0); // inside "Alpha."

    await page.getByTestId("dock-cut").click();
    await expect.poll(() => bodyValue(page)).toBe("Beta. Gamma.");
    await page.getByTestId("dock-undo").click();
    await expect.poll(() => bodyValue(page)).toBe("Alpha. Beta. Gamma.");
  });

  test("dock navigation moves the caret (no selection) and extends it (with a selection)", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.fill("One. Two. Three."); // sentence starts at 0, 5, 10
    await body.click();

    // No selection: "next sentence" moves the caret to the next boundary.
    await setCaret(page, 0);
    await page.getByTestId("dock-next-sentence").click();
    expect(await selection(page)).toEqual({ start: 5, end: 5 });

    // With a selection: "next sentence" extends the trailing edge, anchoring the start.
    await setCaret(page, 0, 4);
    await page.getByTestId("dock-next-sentence").click();
    expect(await selection(page)).toEqual({ start: 0, end: 5 });

    // "Last marker" jumps to end-of-text.
    await setCaret(page, 2);
    await page.getByTestId("dock-last").click();
    expect(await selection(page)).toEqual({ start: 16, end: 16 });
  });

  test("the Preview tab renders the markdown being edited", async ({ page }) => {
    await page.goto("/app/snippets/new");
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

  test("a dock navigation jump scrolls the off-screen caret to ~25% of the viewport", async ({ page }) => {
    await page.goto("/app/snippets/new");
    const body = page.getByTestId("snippet-body-input");
    await expect(body).toBeVisible({ timeout: 20_000 });
    await body.click(); // engage the dock

    // A body far taller than the viewport (80 one-sentence lines = one paragraph).
    const long = Array.from({ length: 80 }, (_, i) => `Line ${i + 1} of the passage.`).join("\n");
    await body.fill(long);

    // Park the caret mid-document (off-screen, below the fold). Setting the
    // selection directly must NOT scroll — only the nav buttons do that now.
    await setCaret(page, Math.floor(long.length / 2));
    expect(
      await page.evaluate(() =>
        Math.max(window.scrollY, document.body.scrollTop, document.documentElement.scrollTop)
      )
    ).toBe(0);

    // A dock navigation jump (next sentence) reveals the caret.
    await page.getByTestId("dock-next-sentence").click();

    // The caret line (no wrapping at this width) re-anchors ~a quarter down the
    // viewport — high above the docked toolbar / keyboard. Poll for the rAF scroll.
    const caretRatio = () =>
      page.evaluate(() => {
        const el = document.querySelector('[data-testid="snippet-body-input"]') as HTMLTextAreaElement;
        const cs = getComputedStyle(el);
        const lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
        const lineIndex = el.value.slice(0, el.selectionEnd).split("\n").length - 1;
        const y = el.getBoundingClientRect().top + parseFloat(cs.paddingTop) + lineIndex * lh;
        const vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        return y / vh;
      });
    await expect.poll(caretRatio).toBeLessThan(0.4); // not buried behind the dock
    expect(await caretRatio()).toBeGreaterThan(0.12); // ~25%, not pinned to the top
  });

  test("share-target draft pre-fills the new-snippet editor", async ({ page, uid }) => {
    const [draft] = (await supaInsert("snippet_drafts", [
      {
        user_id: uid,
        body_markdown: "Shared highlighted passage.",
        source_url: "https://example.com/article",
      },
    ])) as { id: string }[];

    await page.goto(`/app/snippets/new?draft=${draft.id}`);

    // Cold-compile of /snippets/new + the draft API under full-suite load can
    // exceed the default 5s before the prefill effect resolves. (The textarea
    // shows decorated text, so match the canonical content as a substring.)
    await expect(page.getByTestId("snippet-body-input")).toHaveValue(
      /Shared highlighted passage\./,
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
    const textShare = await page.request.post("/app/api/share", {
      form: { text: "A shared thought to keep." },
      maxRedirects: 0,
    });
    expect(textShare.status()).toBe(303);
    expect(textShare.headers()["location"]).toContain("/snippets/new");

    const emptyShare = await page.request.post("/app/api/share", {
      form: {},
      maxRedirects: 0,
    });
    expect(emptyShare.status()).toBe(303);
  });

  test("archiving a snippet moves it to the Archive tab, distinguishable by its stats footer", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Archive me", body_markdown: "body to archive", position: 1 },
    ])) as { id: string }[];

    await page.goto(`/app/snippets/${snip.id}`);
    await expect(page.getByTestId("snippet-archive")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-archive").click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });

    // No longer in the active list.
    await expect(page.getByText("Archive me")).toHaveCount(0);

    // Present in the Archive tab. Type badges were dropped (type is inferrable):
    // a snippet card surfaces a word-count / listen-time footer instead.
    await page.goto("/app/archive");
    const card = page.getByTestId("snippet-card").filter({ hasText: "Archive me" });
    await expect(card).toBeVisible({ timeout: 20_000 }); // first /archive hit cold-compiles
    await expect(card).toContainText("min listen");
    await expect(card).not.toContainText("Snippet");
  });

  test("archive is one combined stack — most-recently-archived first, types interleaved", async ({ page, uid }) => {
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

    await page.goto("/app/archive");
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
  });

  test("tapping an archived snippet opens its reading view", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Archived readable",
        body_markdown: "# Archived readable\n\nStill **viewable** from archive.",
        archival_status: "archived",
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto("/app/archive");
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
