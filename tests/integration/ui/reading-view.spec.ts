import { test, expect, supaInsert, supaGet, pace } from "./_fixtures";

// ─────────────────────────────────────────────────────────────────────────────
// READING-VIEW DOMAIN — the passage reading screen: the instant client overlay,
// the reading-screen action block, back-navigation from detail screens, and
// edge/safe-area clearance of the reading controls.
//
// Consolidated from: passage-overlay · snippet-action-icons · snippet-screen-polish
// · edit-back-nav · edge-padding. Per-worker isolation (see _fixtures.ts): clean
// slate per test. (Masthead auto-scroll clearance lives in mastbar-clearance.spec.ts.)
// ─────────────────────────────────────────────────────────────────────────────

// ── Instant passage overlay ────────────────────────────────────────────────────
// The home → passage transition is an INSTANT client overlay (ReaderProvider), not a
// route navigation: tapping a passage renders the reading view from the snippet the home
// list already holds — no server round-trip — while the URL still becomes /passages/[id]
// (history.pushState) so back / deep-link / share behave. Home stays mounted underneath,
// so backing out is instant too. These lock that behaviour + the deep-link route fallback.
async function seedPassage(uid: string) {
  const rows = await supaInsert<{ id: string }>("snippets", [
    {
      user_id: uid,
      title: "Overlay Passage",
      body_markdown: "First paragraph to read.\n\nSecond paragraph, a little longer than the first.",
      position: 1,
      collection_position: 1,
      archival_status: "active",
    },
  ]);
  return rows[0].id;
}

test.describe("Instant passage overlay", () => {
  test("tapping a passage opens the reading overlay over the still-mounted home", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");

    const card = page.getByTestId("snippet-card-link").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    // The overlay is up, the reading content rendered (computed in-browser), URL updated.
    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();
    // Scope the title to the overlay — the home card underneath still shows it too.
    // (Visible h1, but aria-hidden — the dialog name carries the title for AT,
    // so locate by CSS, not role. See passage-sr.spec.ts.)
    await expect(overlay.locator("h1.read-title")).toHaveText("Overlay Passage");
    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/);

    // Proof it's an overlay, NOT a navigation: the home Collection list is STILL mounted
    // underneath (a route change would have unmounted it).
    await expect(page.getByTestId("collection-list")).toBeAttached();
  });

  test("opening lands focus on the Listen button inside a dialog named 'Passage: {title}'", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();

    // The screen-reader handoff is two SHORT utterances: focus starts on Listen
    // (one Enter from narration) and one concise live region confirms which
    // passage — nothing else is auto-read (the gap-1 run-on came from focusing
    // the container, which made Orca read the dialog's entire contents).
    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay).toHaveAttribute("aria-label", "Passage: Overlay Passage");
    await expect(page.getByTestId("snippet-play")).toBeFocused();
    await expect(page.getByTestId("snippet-play")).toHaveAccessibleName("Listen");
    // Identical text to the dialog label (TalkBack reads the label; Orca needs
    // the live region — same words either way).
    await expect(overlay.locator("[role=status]")).toHaveText("Passage: Overlay Passage");
  });

  test("the in-app back button closes the overlay and returns to home (no reload)", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page.getByTestId("reader-overlay")).toBeVisible();

    // Tag the live document so we can prove home was never reloaded on the way back.
    await page.evaluate(() => ((window as unknown as { __kept?: boolean }).__kept = true));

    await page.getByTestId("back-button").click();
    await expect(page.getByTestId("reader-overlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("collection-list")).toBeVisible();
    // Same document (no full navigation) — the marker survived.
    expect(await page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept)).toBe(true);
  });

  test("browser Back closes the overlay too", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/passages\//);
    await expect(page.getByTestId("reader-overlay")).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("reader-overlay")).toHaveCount(0);
  });

  test("archiving from the overlay drops the passage from the home list", async ({ page, uid }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await expect(page.getByTestId("snippet-card")).toHaveCount(1);

    await page.getByTestId("snippet-card-link").first().click();
    await expect(page.getByTestId("reader-overlay")).toBeVisible();
    await page.getByTestId("snippet-archive").click();

    // Overlay closes back to home, and the archived passage is gone from the live list
    // (the home list never unmounted, so the reader signalled its removal).
    await expect(page.getByTestId("reader-overlay")).toHaveCount(0);
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("snippet-card")).toHaveCount(0);
  });

  test("a cold deep-link to /passages/[id] still renders the reading view (route fallback)", async ({ page, uid }) => {
    const id = await seedPassage(uid);
    await page.goto(`/app/passages/${id}`);

    await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator("h1.read-title")).toHaveText("Overlay Passage");
    await expect(page.getByTestId("snippet-play")).toBeVisible();
    // The deep-link header carries the in-app back affordance (its history target
    // depends on how the URL was reached, so we only assert it's present here).
    await expect(page.getByTestId("back-button")).toBeVisible();
  });
});

// ── Reading-screen actions (Listen / Refine primary; edit/share/archive/delete) ─
// Consolidates snippet-action-icons + snippet-screen-polish. The read-only layout
// assertions (block layout, icon-only labels, no type badge, no viewer tabs) all
// ride ONE navigation; mutating actions (share/delete/archive) stay separate.
async function seedActionSnippet(uid: string): Promise<string> {
  const rows = (await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Action Icons Snippet",
      body_markdown: "Para one.\n\nPara two.",
      position: 1,
    },
  ])) as { id: string }[];
  return rows[0].id;
}

test.describe("Reading-screen actions (Edit / Refine / Archive / Share / Delete)", () => {
  let id: string;

  test.beforeEach(async ({ uid }) => {
    id = await seedActionSnippet(uid);
  });

  test("Listen + Refine primary; edit/share/archive/delete an icon toolbar; no type badge or viewer tabs", async ({ page }) => {
    await page.goto(`/app/passages/${id}`);
    const title = page.locator("h1", { hasText: "Action Icons Snippet" });
    await expect(title).toBeVisible({ timeout: 20_000 });

    const listen = page.getByTestId("snippet-play");
    const refine = page.getByTestId("snippet-refine");
    const edit = page.getByTestId("snippet-edit-button");
    const archive = page.getByTestId("snippet-archive");
    const share = page.getByTestId("snippet-share");
    const del = page.getByTestId("snippet-delete");

    // Every action is present.
    for (const b of [listen, refine, edit, archive, share, del]) {
      await expect(b).toBeVisible();
    }

    // The secondary actions are icon-only — no text labels leak through.
    await expect(edit).not.toContainText("Edit");
    await expect(archive).not.toContainText("Archive");
    await expect(share).not.toContainText("Share");
    await expect(del).not.toContainText("Delete");

    // The primary actions carry their labels.
    await expect(listen).toContainText("Listen");
    await expect(refine).toContainText("Refine");

    // No "Snippet" type badge on the reading screen (folded from snippet-screen-polish).
    await expect(page.getByText("Snippet", { exact: true })).toHaveCount(0);

    // Everything sits below the title; the icon toolbar (edit/share/archive/delete)
    // is one row.
    const tb = (await title.boundingBox())!;
    const iconBoxes = await Promise.all([edit, share, archive, del].map((b) => b.boundingBox()));
    for (const box of iconBoxes) {
      expect(box).toBeTruthy();
      expect(box!.y).toBeGreaterThan(tb.y + tb.height - 1);
      expect(Math.abs(box!.y - iconBoxes[0]!.y)).toBeLessThan(8);
    }

    // Each action exists exactly once (no duplicate bottom pill row).
    await expect(archive).toHaveCount(1);
    await expect(del).toHaveCount(1);

    // No Markdown/Raw-HTML view tabs in the viewer (folded from snippet-screen-polish;
    // de-dups the same guard formerly duplicated in snippets.spec.ts).
    await expect(page.getByTestId("snippet-rendered")).toBeVisible();
    await expect(page.getByTestId("view-markdown")).toHaveCount(0);
    await expect(page.getByTestId("view-html")).toHaveCount(0);
  });

  test("Share opens the share sheet for this snippet", async ({ page }) => {
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("snippet-share")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-share").click();
    await expect(page.getByTestId("share-sheet")).toBeVisible();
  });

  test("Delete asks for confirmation; Cancel keeps the snippet, Confirm deletes it", async ({ page }) => {
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("snippet-delete")).toBeVisible({ timeout: 20_000 });

    // Tapping Delete opens the confirmation dialog instead of deleting.
    await page.getByTestId("snippet-delete").click();
    await expect(page.getByTestId("confirm-dialog")).toBeVisible({ timeout: 5_000 });

    // Cancel: stay on the page, snippet untouched (still active).
    await page.getByTestId("confirm-dialog-cancel").click();
    await expect(page.getByTestId("confirm-dialog")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/passages/${id}$`));
    let rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("active");

    // Confirm: deletes (soft-delete → archival_status "deleted") and returns to the list.
    await page.getByTestId("snippet-delete").click();
    await page.getByTestId("confirm-dialog-confirm").click();
    await page.waitForURL((u) => new URL(u).pathname === "/app");
    rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("deleted");
  });

  test("Archive archives the snippet and returns to the list", async ({ page }) => {
    await page.goto(`/app/passages/${id}`);
    await expect(page.getByTestId("snippet-archive")).toBeVisible({ timeout: 20_000 });
    await page.getByTestId("snippet-archive").click();
    await page.waitForURL((u) => new URL(u).pathname === "/app");

    const rows = await supaGet<{ archival_status: string }>(
      "snippets",
      `id=eq.${id}&select=archival_status`
    );
    expect(rows[0]?.archival_status).toBe("archived");
  });
});

// ── Back navigation from detail screens ────────────────────────────────────────
// Regression: after tapping the pencil/edit icon the user could no longer get
// back to a previous screen. On an installed iOS PWA (standalone, no browser
// chrome) the header `‹` is the ONLY back affordance, so detail pages that
// render <AppHeader/> without the `back` prop trap the user. The view page had
// the button; the edit / new / settings pages did not. See AppHeader.tsx +
// (tabs)/layout.tsx ("…render their own <AppHeader back/> with no MainNav").
async function seedBackNavSnippet(uid: string): Promise<string> {
  const rows = (await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Back Nav Snippet",
      body_markdown: "Para one.\n\nPara two.",
      position: 1,
    },
  ])) as { id: string }[];
  return rows[0].id;
}

test.describe("Back navigation from detail screens", () => {
  test("back works after entering edit mode via the pencil icon", async ({ page, uid }) => {
    const id = await seedBackNavSnippet(uid);

    // Real flow: list → snippet view → edit, so history mirrors the user's.
    await page.goto("/app");
    await page.getByText("Back Nav Snippet").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${id}$`), { timeout: 20_000 });

    // View has a working back button.
    await expect(page.getByTestId("back-button")).toBeVisible();

    // Enter edit mode via the pencil. (Generous timeout: in dev the edit route
    // compiles on first hit — a known cold-compile delay, not the bug.)
    await page.getByTestId("snippet-edit-button").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${id}/edit$`), { timeout: 20_000 });
    await expect(page.getByTestId("snippet-body-input")).toBeVisible();

    // THE BUG: the edit screen must still offer a back affordance.
    await expect(page.getByTestId("back-button")).toBeVisible();

    // And it must actually navigate back to the snippet view.
    await page.getByTestId("back-button").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${id}$`), { timeout: 20_000 });

    // From the view, back again returns to the main list — the user's goal.
    await page.getByTestId("back-button").click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 20_000 });
  });

  test("new-snippet screen has a back affordance", async ({ page }) => {
    await page.goto("/app");
    await page.goto("/app/passages/new");
    await expect(page.getByTestId("snippet-body-input")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("back-button")).toBeVisible();
  });

  // Settings is now a PRIMARY bottom-nav tab (not a detail screen), so it doesn't
  // need a back button — the bottom nav is always present to move away from it.
  test("settings is a primary tab with the bottom nav (not a back-trap)", async ({ page }) => {
    await page.goto("/app/settings");
    await expect(page.getByTestId("settings-title")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("tab-settings")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("tab-active")).toBeVisible();
  });
});

// ── Edge padding / safe-area for reading controls ──────────────────────────────
// Minimum horizontal clearance (px) we require between an edge-anchored
// interactive control and the screen edge. Matches the 1rem fixed floor of the
// `max(1rem, env(safe-area-inset-*))` padding (safe-area insets are 0 in
// headless Chromium, so this checks the floor; the inset adds more on device).
const MIN_EDGE_GAP = 14;

async function seedEdgeSnippet(uid: string) {
  await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Edge Padding Snippet",
      body_markdown: "First paragraph for playback.\n\nSecond paragraph for playback.",
      position: 1,
      archival_status: "active",
    },
  ]);
}

test.describe("Edge padding / safe-area for interactive controls", () => {
  // iPhone-ish portrait width to mimic the rounded-corner device.
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ uid, context }) => {
    await seedEdgeSnippet(uid);
    await pace(context); // short beat for the MiniPlayer-mount play
  });

  test("the viewport opts into safe-area insets (viewport-fit=cover)", async ({ page }) => {
    await page.goto("/app");
    const content = await page.locator('meta[name="viewport"]').getAttribute("content");
    expect(content ?? "").toContain("viewport-fit=cover");
  });

  test("the snippet Play button clears the right screen edge", async ({ page, viewport }) => {
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 30_000 });

    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    const box = await play.boundingBox();
    expect(box).not.toBeNull();
    // Right edge sits at least MIN_EDGE_GAP px in from the screen's right edge.
    expect(viewport!.width - (box!.x + box!.width)).toBeGreaterThanOrEqual(MIN_EDGE_GAP);
  });

  test("the MiniPlayer play button clears the left screen edge (rounded corner)", async ({ page }) => {
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 30_000 });

    // Enqueue playback so the MiniPlayer mounts (no real audio needed).
    await page.getByTestId("snippet-play").click();
    const miniPlay = page.getByTestId("mini-play");
    await expect(miniPlay).toBeVisible({ timeout: 10_000 });

    const box = await miniPlay.boundingBox();
    expect(box).not.toBeNull();
    // Left edge sits at least MIN_EDGE_GAP px in from the screen's left edge,
    // so the button isn't tucked under the rounded bottom-left corner.
    expect(box!.x).toBeGreaterThanOrEqual(MIN_EDGE_GAP);
  });
});
