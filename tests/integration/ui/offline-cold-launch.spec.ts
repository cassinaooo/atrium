import { test, expect, supaInsert } from "./_fixtures";

// Cold-launching the INSTALLED PWA while offline. Before the app-shell cache,
// the service worker only served a downloaded passage's DATA — the document and
// its JS/CSS chunks always hit the network, so opening the app offline failed
// and home never rendered (only the "you're offline" screen). The shell cache
// (network-first navigations + cache-first static + network-first list) fixes
// that: after one online visit, a fresh navigation with the network DEAD still
// boots home and shows the last-seen passages.
//
// We can't truly "relaunch a PWA" in Playwright, but a fresh `page.goto("/app")`
// with every network call aborted is the same code path: a top-level navigation
// the service worker must satisfy from cache. As in offline-download.spec.ts we
// kill the network at the ROUTE layer (abort) because `setOffline` does NOT route
// the service worker's OWN fetch — only `context.route` does.

async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

test.describe("Offline cold launch (installed PWA)", () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
  });

  test("relaunching offline renders home from the cached shell + list", async ({
    page,
    context,
    uid,
  }) => {
    await insert(uid, {
      title: "Cached Passage",
      body_markdown: "A short passage that was on screen before going offline.",
      position: 1,
      collection_position: 1,
      archival_status: "active",
    });

    // ---- ONLINE: take SW control, then warm the shell + list caches ----
    await page.goto("/app");
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The SW claims on activate; the FIRST navigation isn't controlled yet, so
    // wait for control then reload — that controlled navigation + its list fetch
    // are what the network-first handlers store.
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
    await page.reload();
    await expect(
      page.getByTestId("snippet-card-link").filter({ hasText: "Cached Passage" }).first(),
    ).toBeVisible({ timeout: 20_000 });

    // The document shell and the home list really landed in the shell cache.
    const warmed = await page.evaluate(async () => {
      const c = await caches.open("reader-shell-v2");
      const paths = (await c.keys()).map((r) => new URL(r.url).pathname);
      return { hasShell: paths.includes("/app"), hasList: paths.includes("/app/api/snippets") };
    });
    expect(warmed.hasShell).toBe(true);
    expect(warmed.hasList).toBe(true);

    // ---- GO OFFLINE: abort every network call (this is what reaches the SW's
    // own fetch) so the shell + list can only come from cache ----
    await context.route("**/*", (r) => r.abort());
    await context.setOffline(true);

    // ---- COLD LAUNCH: a fresh start_url navigation with the network dead ----
    await page.goto("/app");

    // Home renders — the banner, the compose FAB, and the cached passage — instead
    // of an offline wall.
    await expect(page.getByTestId("offline-banner")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(
      page.getByTestId("snippet-card-link").filter({ hasText: "Cached Passage" }).first(),
    ).toBeVisible({ timeout: 20_000 });
  });
});
