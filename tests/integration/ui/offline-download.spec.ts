import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// The offline-download feature: explicitly download a passage (warm the reader's
// data cache), then read it — text + audio + highlight + scrubber — with the
// network DISABLED. Runs in estimate mode (CI default): the highlight + scrubber
// derive from the client estimate, so no alignment network is needed offline; the
// audio is the real cache-served-offline proof.

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// Long enough to clear the paragraph-coalescing floor so each paragraph stays its
// own clip (the download must warm more than one audio URL).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

test.describe("Offline download", () => {
  test.beforeEach(() => {
    test.setTimeout(120_000);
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
    // Keep stable references so the stub can be removed before the offline phase.
    const ttsPattern = /\/api\/snippets\/[0-9a-f-]+\/tts/;
    const ttsStub = (r: import("@playwright/test").Route) =>
      r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    await context.route(ttsPattern, ttsStub);

    // ---- ONLINE: open the passage and download it ----
    await page.goto(`/app/snippets/${id}`);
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

    // Kill the data network. We do it at the ROUTE layer (abort) because Playwright's
    // setOffline does NOT route the service worker's OWN fetch through the offline
    // emulation — a cache MISS would still reach the server. The download stub above
    // proved context.route DOES intercept the SW's fetch, so an abort here guarantees
    // a miss fails. setOffline stays on too, for navigator.onLine (the banner) + realism.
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
