import { test, expect, supaInsert } from "./_fixtures";

// Regression for the offline banner covering the top bar's title.
//
// The offline banner is a sticky in-flow strip at z-61; each `.masthead` (home +
// reader header) sticks just BELOW it at z-30 via `--masthead-top`.
//
// Two distinct bugs are guarded here:
//
// 1. NARROW VIEWPORT — the `--masthead-top` offset must equal the banner's REAL
//    height. The CSS default (`--offline-banner-h`) is a SINGLE-LINE estimate; on
//    narrow viewports (Fold cover screen) the text WRAPS and the banner grows
//    taller, so the stale estimate left the masthead pinned too high. OfflineBanner
//    now measures the banner and pins `--masthead-top` to its real height.
//
// 2. READING OVERLAY (home → passage) — the overlay is `position:fixed; inset:0`,
//    so the in-flow banner can't push it down like it does the home/route masthead;
//    its masthead rendered UNDER the banner at EVERY width. The cold `/snippets/[id]`
//    route is in normal flow, so it was fine (matches the user's "refresh works,
//    coming from home doesn't"). Offline now drops `.reader-overlay` below the banner.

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
  test("masthead sticks exactly below a WRAPPED offline banner (narrow viewport)", async ({
    page,
  }) => {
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

  test("reading overlay (home → passage) sits below the banner, title unobscured", async ({
    page,
    uid,
  }) => {
    await seedPassage(uid);
    await page.goto("/app");
    await page.getByTestId("snippet-card-link").first().click();

    const overlay = page.getByTestId("reader-overlay");
    await expect(overlay).toBeVisible();
    await expect(overlay.getByRole("heading", { name: "Overlay Passage" })).toBeVisible();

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
