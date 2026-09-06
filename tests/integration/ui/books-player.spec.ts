import { test, expect, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

// The books player: pre-rendered clips from the public GCS bucket, mounted
// only when a paragraph is tapped, one docked player per language (one visible
// at a time), a login prompt after two clips end, close = plain page for the
// rest of the session (reload re-arms).
//
// All network audio is stubbed: clip requests are served a tiny real fMP4
// fixture, markers a hand-made JSON — no Vertex/aligner in tests.

const ROUTE = "/app/books/translations/historyes-of-troye";
const AUDIO_BASE = "https://storage.googleapis.com/reader-app-496702-book-page-images/historyes-of-troye/audio";
const FIXTURE = path.join(__dirname, "fixtures", "books-clip.m4a");

const MARKERS = JSON.stringify({
  audioSec: 2.0,
  quality: { ok: true, mean_score: 0.8, span_coverage: 0.99, low_conf_from_index: null },
  sentences: [
    { i: 0, start: 0, end: 0.9, score: 0.8, cs: 0, ce: 30 },
    { i: 1, start: 1.0, end: 1.9, score: 0.8, cs: 30, ce: 60 },
  ],
});

async function stubAudio(page: Page) {
  const clip = fs.readFileSync(FIXTURE);
  await page.route(`${AUDIO_BASE}/**`, async (route) => {
    const url = route.request().url();
    if (url.endsWith(".markers.json")) {
      return route.fulfill({ contentType: "application/json", body: MARKERS });
    }
    return route.fulfill({ contentType: "audio/mp4", body: clip });
  });
}

const FIRST_PRINTED = '[data-testid="book-page"]:not([data-blank])';

async function waitPlaying(page: Page) {
  // Playback STARTED (not just metadata) — see feedback-audio-test-leadin-flake.
  await page.waitForFunction(() => {
    const a = document.querySelector<HTMLAudioElement>("audio[data-testid=book-audio]");
    return !!a && !a.paused && a.currentTime > 0;
  });
}

test.describe("Books player", () => {
  test.beforeEach(async ({ page }) => {
    // SW-controlled fetches bypass page.route — keep the SW from registering
    // so the GCS clip stubs actually intercept. Stub register (never resolves)
    // rather than deleting the container: layout effects touch
    // navigator.serviceWorker and must not throw.
    await page.addInitScript(() => {
      if (navigator.serviceWorker) {
        navigator.serviceWorker.register = () => new Promise(() => {});
      }
    });
    await stubAudio(page);
    await page.goto(ROUTE);
  });

  test("no player until a paragraph is tapped; tap mounts and plays that language", async ({ page }) => {
    await expect(page.getByTestId("book-player")).toHaveCount(0);

    const first = page.locator(FIRST_PRINTED).first();
    await first.getByTestId("para-original").first().click();

    const player = page.getByTestId("book-player");
    await expect(player).toBeVisible();
    await expect(player).toContainText(/original/i);
    await waitPlaying(page);

    // The tapped paragraph is highlighted; its sentence spans exist and one is active.
    await expect(first.getByTestId("para-original").first()).toHaveAttribute("data-playing", "true");
    await expect(first.locator("[data-sent].book-sent-active").first()).toBeVisible();
  });

  test("tapping the other column switches to the other language's player", async ({ page }) => {
    const first = page.locator(FIRST_PRINTED).first();
    await first.getByTestId("para-original").first().click();
    await expect(page.getByTestId("book-player")).toContainText(/original/i);

    await first.getByTestId("para-translation").first().click();
    await expect(page.getByTestId("book-player")).toContainText(/tradu/i);
    await waitPlaying(page);
    await expect(first.getByTestId("para-translation").first()).toHaveAttribute("data-playing", "true");
  });

  test("close reverts to a plain page for the session; reload re-arms", async ({ page }) => {
    const first = page.locator(FIRST_PRINTED).first();
    await first.getByTestId("para-original").first().click();
    await expect(page.getByTestId("book-player")).toBeVisible();

    await page.getByTestId("book-player-close").click();
    await expect(page.getByTestId("book-player")).toHaveCount(0);

    // Tapping again does nothing now — plain page, text selectable.
    await first.getByTestId("para-original").first().click();
    await expect(page.getByTestId("book-player")).toHaveCount(0);

    await page.reload();
    await stubAudio(page);
    await page.locator(FIRST_PRINTED).first().getByTestId("para-original").first().click();
    await expect(page.getByTestId("book-player")).toBeVisible();
  });

  test("login prompt after two clips end; dismissing keeps playing and never re-prompts", async ({ page }) => {
    const first = page.locator(FIRST_PRINTED).first();
    await first.getByTestId("para-original").first().click();
    await waitPlaying(page);

    // Clips are ~2s fixtures; after the 2nd ends the prompt shows and audio pauses.
    await expect(page.getByTestId("book-login-prompt")).toBeVisible({ timeout: 15000 });
    const paused = await page.evaluate(
      () => document.querySelector<HTMLAudioElement>("audio[data-testid=book-audio]")?.paused,
    );
    expect(paused).toBe(true);
    // CTA carries the claim/login link.
    await expect(page.getByTestId("book-login-cta")).toHaveAttribute("href", /login|\/i\//);

    await page.getByTestId("book-login-dismiss").click();
    await expect(page.getByTestId("book-login-prompt")).toHaveCount(0);
    await waitPlaying(page);

    // A third clip ending must NOT re-prompt.
    await page.waitForTimeout(2500);
    await expect(page.getByTestId("book-login-prompt")).toHaveCount(0);
  });
});
