import { test, expect, supaInsert } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

// Per-worker isolation (see _fixtures.ts): `uid` is this worker's own user with a
// clean slate per test, so no delete-all and no serial mode are needed.
async function insert(uid: string, row: object): Promise<string> {
  const rows = await supaInsert<{ id: string }>("snippets", [{ user_id: uid, ...row }]);
  return rows[0].id;
}

const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

// Long enough (>~30s) to clear the paragraph-coalescing floor so each stays its own
// segment/clip (this test needs three distinct paragraphs).
const longPara = (lead: string) =>
  `${lead} ` + "This clause pads the paragraph past the coalescing floor so it stays its own clip. ".repeat(6);

test.describe("Paragraph playback + highlight", () => {
  test.beforeEach(async () => {
    test.setTimeout(90_000);
  });

  test("Play highlights the current paragraph; next + tap move the highlight", async ({ page, uid }) => {
    // Three paragraphs (blank-line separated) -> three segments/tracks.
    const id = await insert(uid, {
      title: "Magnifica",
      body_markdown: `${longPara("First paragraph here.")}\n\n${longPara("Second paragraph here.")}\n\n${longPara("Third paragraph here.")}`,
      position: 1,
    });

    await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
      await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
    });

    await page.goto(`/app/snippets/${id}`);

    // The rendered view shows discrete, tappable paragraph blocks.
    await expect(page.getByTestId("seg-0")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-2")).toBeVisible();

    // Play -> first paragraph becomes active (highlighted).
    await page.getByTestId("snippet-play").click();
    await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("seg-0")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-1")).not.toHaveAttribute("data-active", "true");

    // Tap the second paragraph -> highlight moves there (paragraph navigation is
    // by tapping now; the player has no prev/next buttons).
    await page.getByTestId("seg-1").click({ delay: 40 });
    await expect(page.getByTestId("seg-1")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-0")).not.toHaveAttribute("data-active", "true");

    // Tap the third paragraph -> it becomes active (jump-to-here).
    await page.getByTestId("seg-2").click({ delay: 40 });
    await expect(page.getByTestId("seg-2")).toHaveAttribute("data-active", "true");
    await expect(page.getByTestId("seg-1")).not.toHaveAttribute("data-active", "true");
  });
});
