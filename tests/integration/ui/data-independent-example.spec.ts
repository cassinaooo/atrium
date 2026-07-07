import { test, expect, supaInsert, supaGet } from "./_fixtures";

// Canonical example of the per-worker isolation pattern (see _fixtures.ts) AND a
// self-test of the fixture. It is parallel-safe by construction: the `uid` fixture
// gives this worker its OWN seeded user with a clean slate, and the `test-worker`
// cookie makes the app render exactly that user's data — so this can run alongside
// any other spec with no collisions, no tags, and no delete-all.
test.describe("per-worker isolation (example + self-test)", () => {
  test("a seeded item is owned by this worker's user and visible on the home screen", async ({ page, uid }) => {
    const title = "Example item";

    const [item] = await supaInsert<{ id: string }>("items", [
      { user_id: uid, type: "link", title, url: "https://example.com/x", position: 1, is_read: false },
    ]);
    expect(item?.id).toBeTruthy();

    // Clean slate per the fixture, so this worker's user owns exactly one item — a
    // global count is safe here precisely because the dataset is isolated.
    const mine = await supaGet("items", `user_id=eq.${uid}&select=id`);
    expect(mine).toHaveLength(1);

    await page.goto("/app");
    await expect(page.getByText(title)).toBeVisible({ timeout: 20_000 });
  });
});
