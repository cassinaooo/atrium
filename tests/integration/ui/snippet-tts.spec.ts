import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so the test process can reach the local Supabase REST API.
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";

function supaHeaders() {
  return { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };
}
async function supaGet(table: string, qs: string) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { headers: supaHeaders() });
  return r.json();
}
async function supaDelete(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers: supaHeaders() });
}
async function supaInsert(table: string, rows: object[]): Promise<unknown[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...supaHeaders(), Prefer: "return=representation" },
    body: JSON.stringify(rows),
  });
  return r.json();
}

async function userId(): Promise<string> {
  const users = await supaGet("users", "google_id=eq.test-user&select=id");
  if (!users?.[0]?.id) {
    throw new Error(
      "test-user not found — run: supabase db query \"INSERT INTO users (google_id, email, name) VALUES ('test-user','test@test.com','Test') ON CONFLICT (google_id) DO NOTHING\" --local"
    );
  }
  return users[0].id;
}

// A short but DECODABLE clip (0.5s of silence, fragmented MP4 / AAC — see
// fixtures/silence.m4a, built with the vendored vo-aacenc WASM encoder) so the
// stubbed TTS response actually loads in the <audio> element and reports a
// duration. That's what guards the "0:00 / 0:00 won't play" bug. Read from a
// fixture rather than encoded in-test (the encoder's module interop doesn't
// survive Playwright's transpiler). Fully offline — never calls Vertex.
function fakeAudio(): Buffer {
  return fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));
}

test.describe.configure({ mode: "serial" });

test.describe("Snippet text-to-speech", () => {
  let uid: string;

  test.beforeAll(async () => {
    uid = await userId();
  });

  test.beforeEach(async () => {
    test.setTimeout(90_000);
    await supaDelete("snippets", `user_id=eq.${uid}`);
  });

  test.afterAll(async () => {
    await supaDelete("snippets", `user_id=eq.${uid}`);
  });

  test("Play hands off to the global player, which loads and plays the audio", async ({ page }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Listen to me", body_markdown: "# Listen\n\nThis is **spoken** text.", position: 1 },
    ])) as { id: string }[];

    // Stub the TTS endpoint so we never hit Vertex — return fMP4 audio. Regex so
    // it matches the content-addressed ?v=<hash> query.
    const audioBody = fakeAudio();
    const requestedUrls: string[] = [];
    await page.route(new RegExp(`/api/snippets/${snip.id}/tts`), async (route) => {
      requestedUrls.push(route.request().url());
      await route.fulfill({ status: 200, contentType: "audio/mp4", body: audioBody });
    });

    await page.goto(`/snippets/${snip.id}`);
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // The global MiniPlayer appears, playing this snippet's first paragraph.
    // The status reads "{title} - {current}/{total}" — assert it's on paragraph 1.
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("mini-status")).toContainText("1/");

    // Paragraph 1 was fetched from its content-addressed (?v=<hash>&seg=0) URL.
    // (The gapless engine eagerly fetches later segments too, so assert seg=0 is
    // AMONG the requests rather than pinning the last one.)
    await expect
      .poll(() => requestedUrls.find((u) => u.includes("seg=0")) ?? "", { timeout: 20_000 })
      .toMatch(/[?&]v=[0-9a-f]{64}/);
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

  test("Edit screen shows the speakable text, lets you edit and regenerate it", async ({ page }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Tune me", body_markdown: "# Title\n\nThe **body** text.", position: 1 },
    ])) as { id: string }[];

    await page.goto(`/snippets/${snip.id}/edit`);
    await page.getByTestId("format-speech").click();

    // Derived plain text — no markdown markers read aloud.
    const speech = page.getByTestId("snippet-speech-input");
    await expect(speech).toBeVisible({ timeout: 20_000 });
    await expect(speech).toHaveValue(/Title/);
    await expect(speech).toHaveValue(/body/);
    expect(await speech.inputValue()).not.toContain("#");
    expect(await speech.inputValue()).not.toContain("*");

    // Edit the override and save.
    await speech.fill("A hand tuned spoken version.");
    await page.getByTestId("snippet-save").click();
    await expect(page).toHaveURL(new RegExp(`/snippets/${snip.id}$`), { timeout: 20_000 });

    // The override persisted.
    const rows = await supaGet("snippets", `id=eq.${snip.id}&select=speech_text`);
    expect(rows[0].speech_text).toBe("A hand tuned spoken version.");

    // Regenerate pulls fresh text back from the markdown.
    await page.goto(`/snippets/${snip.id}/edit`);
    await page.getByTestId("format-speech").click();
    await expect(page.getByTestId("snippet-speech-input")).toHaveValue(
      "A hand tuned spoken version.",
      { timeout: 20_000 }
    );
    await page.getByTestId("snippet-speech-regenerate").click();
    await expect(page.getByTestId("snippet-speech-input")).toHaveValue(/body/);

    // Saving after Regenerate must CLEAR the override (speech_text -> null) so TTS
    // keeps deriving from the body on future edits — Regenerate reverts to the
    // markdown-derived text, it does not freeze a new override.
    await page.getByTestId("snippet-save").click();
    await expect(page).toHaveURL(new RegExp(`/snippets/${snip.id}$`), { timeout: 20_000 });
    const afterRegen = await supaGet("snippets", `id=eq.${snip.id}&select=speech_text`);
    expect(afterRegen[0].speech_text).toBeNull();
  });

  test("Play button surfaces an error when synthesis fails", async ({ page }) => {
    const [snip] = (await supaInsert("snippets", [
      { user_id: uid, title: "Broken audio", body_markdown: "body", position: 1 },
    ])) as { id: string }[];

    await page.route(new RegExp(`/api/snippets/${snip.id}/tts`), async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "boom" }) });
    });

    await page.goto(`/snippets/${snip.id}`);
    // Wait for the button (and React hydration) before clicking, else the
    // onClick no-ops on a cold page.
    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    await play.click();

    // The engine's fetch gets a 500 → the player surfaces the error in the bar.
    await expect(page.getByTestId("mini-error")).toBeVisible({ timeout: 20_000 });
  });
});
