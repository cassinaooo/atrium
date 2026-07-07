import { test, expect } from "@playwright/test";

test.describe("PWA installability", () => {
  test("manifest.json has required fields and valid icon sizes", async ({
    request,
  }) => {
    const res = await request.get("/app/manifest.json");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");

    const manifest = await res.json();
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.display).toMatch(/^(standalone|fullscreen|minimal-ui)$/);
    expect(Array.isArray(manifest.icons)).toBe(true);

    const sizes: number[] = manifest.icons.map(
      (i: { sizes: string }) => parseInt(i.sizes.split("x")[0], 10)
    );
    expect(sizes.some((s) => s >= 192)).toBe(true);
    expect(sizes.some((s) => s >= 512)).toBe(true);
  });

  test("manifest icons are reachable with correct content type", async ({
    request,
  }) => {
    const manifestRes = await request.get("/app/manifest.json");
    const manifest = await manifestRes.json();

    const seen = new Set<string>();
    for (const icon of manifest.icons as Array<{ src: string }>) {
      if (seen.has(icon.src)) continue;
      seen.add(icon.src);

      const res = await request.get(icon.src);
      expect(res.status(), `icon ${icon.src} should return 200`).toBe(200);
      expect(
        res.headers()["content-type"],
        `icon ${icon.src} should be image/png`
      ).toContain("image/png");
    }
  });

  test("service worker registers on the home page", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");

    const registered = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      await navigator.serviceWorker.ready;
      const reg = await navigator.serviceWorker.getRegistration("/app");
      return !!reg;
    });

    expect(registered).toBe(true);
  });
});
