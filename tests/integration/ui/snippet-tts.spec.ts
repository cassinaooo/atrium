import { test, expect, supaInsert, supaGet } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed. Each test
// seeds its own snippet under `uid`.

// A short but DECODABLE clip (0.5s of silence, fragmented MP4 / AAC — see
// fixtures/silence.m4a, built with the vendored vo-aacenc WASM encoder) so the
// stubbed TTS response actually loads in the <audio> element and reports a
// duration. That's what guards the "0:00 / 0:00 won't play" bug. Read from a
// fixture rather than encoded in-test (the encoder's module interop doesn't
// survive Playwright's transpiler). Fully offline — never calls Vertex.
function fakeAudio(): Buffer {
  return fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));
}

test.describe("Snippet text-to-speech", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("Play hands off to the global player, which loads and plays the audio", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Listen to me", body_markdown: "# Listen\n\nThis is **spoken** text.", position: 1 },
    ])) as { id: string }[];

    // Stub the TTS endpoint so we never hit Vertex — return fMP4 audio. Regex so
    // it matches the content-addressed ?v=<hash> query.
    const audioBody = fakeAudio();
    const requestedUrls: string[] = [];
    await page.route(new RegExp(`/app/api/snippets/${snip.id}/tts`), async (route) => {
      requestedUrls.push(route.request().url());
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: audioBody });
    });

    await page.goto(`/app/passages/${snip.id}`);
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // The global MiniPlayer appears, playing this snippet's first paragraph.
    // The status reads "{title} - {current}/{total}" — assert it's on paragraph 1.
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-status")).toContainText("1/");

    // Paragraph 1 was fetched from its content-addressed (?v=<token>&seg=0) URL.
    // The `?v=` is now the client-derived content-stable token (clipVersion, base36) —
    // a cache-buster, NOT the storage key, which the route derives server-side from
    // seg=0 (see reader-props / clip-version). (The gapless engine eagerly fetches later
    // segments too, so assert seg=0 is AMONG the requests rather than pinning the last.)
    await expect
      .poll(() => requestedUrls.find((u) => u.includes("seg=0")) ?? "", { timeout: 20_000 })
      .toMatch(/[?&]v=[0-9a-z]+/);
    expect(requestedUrls.some((u) => u.includes("seg=0"))).toBe(true);

    // The shared <audio> loads and exposes a finite, non-zero duration — the
    // regression guard for the "0:00 / 0:00 won't play" bug.
    const audio = page.getByTestId("player-audio");
    await expect
      .poll(async () => audio.evaluate((el: HTMLAudioElement) => el.duration), { timeout: 20_000 })
      .toBeGreaterThan(0);
    const dur = await audio.evaluate((el: HTMLAudioElement) => el.duration);
    expect(Number.isFinite(dur)).toBe(true);
  });

  test("editor save preserves an existing speech_text override (Speech tab removed)", async ({ page, uid }) => {
    // The editor no longer has a Speech tab; speech_text stays a DB/API-level
    // override and an editor save must NOT clobber it (the save payload simply
    // omits the field).
    const [snip] = (await supaInsert("snippets", [
      {
        user_id: uid,
        title: "Tune me",
        body_markdown: "# Title\n\nThe **body** text.",
        speech_text: "A hand tuned spoken version.",
        position: 1,
      },
    ])) as { id: string }[];

    await page.goto(`/app/passages/${snip.id}/edit`);
    // Only Markdown + Preview remain.
    await expect(page.getByTestId("format-markdown")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("format-preview")).toBeVisible();
    await expect(page.getByTestId("format-speech")).toHaveCount(0);
    await expect(page.getByTestId("format-html")).toHaveCount(0);

    await page.getByTestId("snippet-title-input").fill("Tune me (edited)");
    await page.getByTestId("snippet-save").click();
    await expect(page).toHaveURL(new RegExp(`/passages/${snip.id}$`), { timeout: 20_000 });

    const rows = await supaGet("snippets", `id=eq.${snip.id}&select=speech_text,title`);
    expect(rows[0].title).toBe("Tune me (edited)");
    expect(rows[0].speech_text).toBe("A hand tuned spoken version.");
  });

  test("Play button surfaces an error when synthesis fails", async ({ page, uid }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Broken audio", body_markdown: "body", position: 1 },
    ])) as { id: string }[];

    await page.route(new RegExp(`/app/api/snippets/${snip.id}/tts`), async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    });

    await page.goto(`/app/passages/${snip.id}`);
    // Wait for the button (and React hydration) before clicking, else the
    // onClick no-ops on a cold page.
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // The engine's fetch gets a 500 → the player surfaces the error in the bar.
    await expect(page.getByTestId("mini-error")).toBeVisible({ timeout: 20_000 });
  });
});
