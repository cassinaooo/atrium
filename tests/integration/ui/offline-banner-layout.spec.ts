import { test, expect } from "@playwright/test";

// Regression for the offline banner covering the top bar's title.
//
// The offline banner is a sticky in-flow strip at z-61; each `.masthead` (home +
// reader header) sticks just BELOW it at z-30 via `--masthead-top`. That offset
// must equal the banner's REAL height. The CSS default (`--offline-banner-h`) is
// only a SINGLE-LINE estimate — on narrow viewports (e.g. the Fold cover screen)
// the banner text WRAPS and the banner grows taller, so the stale estimate left
// the masthead pinned too high and the taller banner overlapped + covered its
// title on scroll. OfflineBanner now measures the banner and pins `--masthead-top`
// to its real height (see OfflineBanner.tsx). No DB/auth content needed: the
// masthead + banner render on the empty home.
test.describe("Offline banner does not cover the masthead", () => {
  test("masthead sticks exactly below a WRAPPED offline banner (narrow viewport)", async ({
    page,
    context,
  }) => {
    // Cover-screen-narrow so the banner text wraps to more than one line.
    await page.setViewportSize({ width: 344, height: 760 });
    await page.goto("/");
    await page.waitForLoadState("networkidle");

    // Flip to offline so the banner renders. Dispatch the window event too —
    // emulated `setOffline` doesn't always re-fire `offline` for `useOnline`.
    await context.setOffline(true);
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

    const m = await page.evaluate(() => {
      const banner = document.querySelector(".offline-banner") as HTMLElement;
      const masthead = document.querySelector(".masthead") as HTMLElement;
      return {
        bannerHeight: banner.offsetHeight,
        mastheadStickyTop: parseFloat(getComputedStyle(masthead).top),
      };
    });

    // Precondition: the banner actually wrapped past its single-line height — the
    // exact case the stale estimate got wrong.
    expect(m.bannerHeight).toBeGreaterThan(28);
    // The masthead sticks exactly at the banner's bottom, so when the page scrolls
    // the two sticky bars abut instead of overlapping — the title stays visible.
    expect(m.mastheadStickyTop).toBe(m.bannerHeight);
  });
});
