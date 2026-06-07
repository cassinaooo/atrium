import { test, expect } from "@playwright/test";
import * as fs from "fs";
import * as path from "path";

// Load .env.test so we can seed a snippet over the REST API.
const envPath = path.resolve(process.cwd(), ".env.test");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m) process.env[m[1].trim()] = m[2].trim();
  }
}

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const SUPA_KEY = process.env.SUPABASE_SECRET_KEY ?? "";
const headers = { apikey: SUPA_KEY, Authorization: `Bearer ${SUPA_KEY}`, "Content-Type": "application/json" };

async function userId(): Promise<string> {
  const r = await fetch(`${SUPA_URL}/rest/v1/users?google_id=eq.test-user&select=id`, { headers });
  return (await r.json())[0].id;
}
async function del(table: string, qs: string) {
  await fetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { method: "DELETE", headers });
}
async function insert(table: string, rows: object[]) {
  await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=minimal" },
    body: JSON.stringify(rows),
  });
}

// Minimum horizontal clearance (px) we require between an edge-anchored
// interactive control and the screen edge. Matches the 1rem fixed floor of the
// `max(1rem, env(safe-area-inset-*))` padding (safe-area insets are 0 in
// headless Chromium, so this checks the floor; the inset adds more on device).
const MIN_EDGE_GAP = 14;

test.describe.configure({ mode: "serial" });

// iPhone-ish portrait width to mimic the rounded-corner device.
test.use({ viewport: { width: 390, height: 844 } });

test.describe("Edge padding / safe-area for interactive controls", () => {
  let uid: string;

  test.beforeAll(async () => {
    uid = await userId();
    await del("snippets", `user_id=eq.${uid}`);
    await insert("snippets", [
      {
        user_id: uid,
        title: "Edge Padding Snippet",
        body_markdown: "First paragraph for playback.\n\nSecond paragraph for playback.",
        position: 1,
        archival_status: "active",
      },
    ]);
  });

  test("the viewport opts into safe-area insets (viewport-fit=cover)", async ({ page }) => {
    await page.goto("/");
    const content = await page
      .locator('meta[name="viewport"]')
      .getAttribute("content");
    expect(content ?? "").toContain("viewport-fit=cover");
  });

  test("the snippet Play button clears the right screen edge", async ({ page, viewport }) => {
    await page.goto("/snippets");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 30_000 });

    const play = page.getByTestId("snippet-play");
    await expect(play).toBeVisible({ timeout: 20_000 });
    const box = await play.boundingBox();
    expect(box).not.toBeNull();
    // Right edge sits at least MIN_EDGE_GAP px in from the screen's right edge.
    expect(viewport!.width - (box!.x + box!.width)).toBeGreaterThanOrEqual(MIN_EDGE_GAP);
  });

  test("the MiniPlayer play button clears the left screen edge (rounded corner)", async ({ page }) => {
    await page.goto("/snippets");
    await page.getByTestId("snippet-card-link").first().click();
    await expect(page).toHaveURL(/\/snippets\/[0-9a-f-]+$/, { timeout: 30_000 });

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
