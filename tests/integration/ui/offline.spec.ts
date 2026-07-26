import { test, expect, supaInsert, pace } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// ─────────────────────────────────────────────────────────────────────────────
// OFFLINE DOMAIN — the PWA's offline story: download-a-passage-then-read-offline,
// cold-launching the installed shell offline, the offline banner's layout, and the
// guard that the removed file-upload/offline-download-of-files feature stays gone.
//
// Consolidated from: offline-download · offline-cold-launch · offline-banner-layout
// · no-offline-downloads. Per-worker isolation (see _fixtures.ts). We kill the data
// network at the ROUTE layer (abort) — setOffline does NOT route the service
// worker's OWN fetch, only context.route does.
// ─────────────────────────────────────────────────────────────────────────────

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// Long enough to clear the paragraph-coalescing floor so each paragraph stays its
// own clip (the download must warm more than one audio URL).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

// ── Offline download (warm the cache, then read offline) ────────────────────────
test.describe("Offline download", () => {
  test.beforeEach(async ({ context }) => {
    test.setTimeout(120_000);
    await pace(context); // short beat for the offline Listen at the end
  });

  test("download a passage, then read it offline (text + audio + highlight + scrubber)", async ({
    page,
    context,
    uid,
  }) => {
    const id = await insert(uid, {
      title: "Offline One",
      body_markdown: `${longPara("First paragraph here.")}\n\n${longPara("Second paragraph here.")}`,
      position: 1,
      collection_position: 1,
      archival_status: "active",
    });
    // A second passage that is NEVER downloaded — the positive control for "offline
    // only works because it was warmed".
    const otherId = await insert(uid, {
      title: "Not Downloaded",
      body_markdown: `${longPara("Alpha paragraph.")}\n\n${longPara("Beta paragraph.")}`,
      position: 2,
      collection_position: 2,
      archival_status: "active",
    });

    // Stub TTS at the CONTEXT level so the service worker's own network fetch (on a
    // cache miss, during the download) is intercepted too — not just page fetches.
    const ttsPattern = /\/api\/snippets\/[0-9a-f-]+\/tts/;
    const ttsStub = (r: import("@playwright/test").Route) =>
      r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    await context.route(ttsPattern, ttsStub);

    // ---- ONLINE: open the passage and download it ----
    await page.goto(`/app/passages/${id}`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    // The SW claims clients on activate; wait until it actually controls this page,
    // otherwise its fetch handler won't serve the cache.
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });

    const downloadBtn = page.getByTestId("snippet-download");
    await expect(downloadBtn).toBeVisible({ timeout: 20_000 });
    await downloadBtn.click();

    // Warming completes → the "available offline" chip appears and the icon goes away.
    await expect(page.getByTestId("offline-available")).toBeVisible({ timeout: 60_000 });
    await expect(page.getByTestId("snippet-download")).toHaveCount(0);

    // The audio clips + the snippet payload really landed in the offline cache.
    const cached = await page.evaluate(async (sid) => {
      const c = await caches.open("reader-offline-v1");
      const urls = (await c.keys()).map((r) => r.url);
      const paths = urls.map((u) => new URL(u).pathname);
      return {
        audioUrls: urls.filter((u) => new URL(u).pathname === `/app/api/snippets/${sid}/tts`),
        hasPayload: paths.includes(`/app/api/snippets/${sid}`),
      };
    }, id);
    expect(cached.audioUrls.length).toBeGreaterThanOrEqual(2);
    expect(cached.hasPayload).toBe(true);
    const oneCachedAudioUrl = cached.audioUrls[0];

    // Drop the fulfilling TTS stub — the offline phase must be honest.
    void ttsStub; // (registered above; removed wholesale below)
    await context.unrouteAll({ behavior: "ignoreErrors" });

    // ---- Load home (online) so the list is in memory, then GO OFFLINE ----
    await page.goto("/app");
    await expect(page.getByTestId("snippet-card-link").first()).toBeVisible({ timeout: 20_000 });

    // Kill the data network at the ROUTE layer (abort) — see the file header.
    await context.route(/\/api\/snippets\//, (r) => r.abort());
    await context.setOffline(true);

    // The global offline banner appears.
    await expect(page.getByTestId("offline-banner")).toBeVisible();

    // ---- OFFLINE: open the downloaded passage from the in-memory list (overlay =
    // no navigation, no app-shell fetch — the data-only offline scope) ----
    await page.getByTestId("snippet-card-link").filter({ hasText: "Offline One" }).first().click();
    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    // TEXT reads offline.
    await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();
    await expect(overlay.getByTestId("seg-0")).toBeVisible();

    // The downloaded audio is served from cache WITH THE NETWORK OFF, while a
    // non-downloaded passage's audio fails — the core guarantee.
    const servedOffline = await page.evaluate(async (u) => {
      try {
        const r = await fetch(u);
        return r.ok;
      } catch {
        return false;
      }
    }, oneCachedAudioUrl);
    expect(servedOffline).toBe(true);

    const controlFailed = await page.evaluate(async (oid) => {
      try {
        const r = await fetch(`/app/api/snippets/${oid}/tts?v=nope&seg=0`);
        return !r.ok; // a network error throws (caught below); a non-ok is also a fail
      } catch {
        return true;
      }
    }, otherId);
    expect(controlFailed).toBe(true);

    // PLAYBACK + HIGHLIGHT + SCRUBBER offline: Listen plays the cache-served clip,
    // the first paragraph highlights, and the scrubber is present.
    await overlay.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(overlay.getByTestId("seg-0")).toHaveAttribute("data-active", "true", { timeout: 20_000 });
    await expect(page.getByTestId("scrub")).toBeVisible();
  });
});

// ── Offline cold launch (installed PWA) ────────────────────────────────────────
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

// ── Offline banner layout (doesn't cover the masthead) ─────────────────────────
async function seedBannerPassage(uid: string) {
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

// `setOffline` doesn't always re-fire the window `offline` event for `useOnline`;
// poll-dispatch it until the banner mounts.
async function goOffline(page: import("@playwright/test").Page) {
  await page.context().setOffline(true);
  await expect
    .poll(
      async () => {
        await page.evaluate(() => window.dispatchEvent(new Event("offline")));
        return page
          .getByTestId("offline-banner")
          .isVisible()
          .catch(() => false);
      },
      { timeout: 10_000 },
    )
    .toBe(true);
}

test.describe("Offline banner does not cover the masthead", () => {
  test("masthead sticks exactly below a WRAPPED offline banner (narrow viewport)", async ({ page }) => {
    // Cover-screen-narrow so the banner text wraps to more than one line.
    await page.setViewportSize({ width: 344, height: 760 });
    await page.goto("/app");
    await page.waitForLoadState("networkidle");
    await goOffline(page);

    const m = await page.evaluate(() => {
      const banner = document.querySelector(".offline-banner") as HTMLElement;
      const masthead = document.querySelector(".masthead") as HTMLElement;
      return {
        bannerHeight: banner.offsetHeight,
        mastheadStickyTop: parseFloat(getComputedStyle(masthead).top),
      };
    });

    // Precondition: the banner actually wrapped past its single-line height.
    expect(m.bannerHeight).toBeGreaterThan(28);
    // The masthead sticks exactly at the banner's bottom — no overlap on scroll.
    expect(m.mastheadStickyTop).toBe(m.bannerHeight);
  });

  test("reading overlay (home → passage) sits below the banner, title unobscured", async ({ page, uid }) => {
    await seedBannerPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();

    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.locator("h1.read-title")).toHaveText("Overlay Passage");

    await goOffline(page);

    const geo = await page.evaluate(() => {
      const banner = document.querySelector(".offline-banner") as HTMLElement;
      const overlayEl = document.querySelector(".reader-overlay") as HTMLElement;
      const masthead = overlayEl.querySelector(".masthead") as HTMLElement;
      const rect = (e: HTMLElement) => {
        const r = e.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      };
      return {
        bannerBottom: rect(banner).bottom,
        overlayTop: rect(overlayEl).top,
        mastheadTop: rect(masthead).top,
      };
    });

    // The overlay (and so its masthead/title) starts at or below the banner's
    // bottom edge — the banner no longer paints over the reading view's top bar.
    expect(geo.overlayTop).toBeGreaterThanOrEqual(geo.bannerBottom - 1);
    expect(geo.mastheadTop).toBeGreaterThanOrEqual(geo.bannerBottom - 1);
  });
});

// ── No file-upload / offline-download-of-files feature (stays removed) ──────────
test.describe("No offline download feature", () => {
  test("home screen has no Upload button", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("button", { name: /upload/i })).not.toBeAttached();
  });

  test("home screen has no file input", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");
    await expect(page.locator('input[type="file"]')).not.toBeAttached();
  });

  test("POST /api/items/file returns 404 or 405 (route removed)", async ({ request }) => {
    const res = await request.post("/app/api/items/file", {
      data: { fileName: "test.pdf", contentType: "application/pdf" },
    });
    // 404 = no route; 405 = Next.js matched /api/items/[id] which has no POST handler
    expect([404, 405]).toContain(res.status());
  });

  test("POST /api/items/file/confirm returns 404", async ({ request }) => {
    const res = await request.post("/app/api/items/file/confirm", {
      data: { filePath: "user/test.pdf", type: "pdf", title: "Test" },
    });
    expect(res.status()).toBe(404);
  });

  test("GET /api/items/[id]/file-url returns 404", async ({ request }) => {
    const res = await request.get("/app/api/items/fake-id/file-url");
    expect(res.status()).toBe(404);
  });
});
