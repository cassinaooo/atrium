import { test, expect, supaInsert, supaGet, testUserId } from "./_fixtures";

// Canonical example of the data-independent pattern (see _fixtures.ts) AND a
// self-test of the fixture helper. It is parallel-safe by construction: it only
// ever creates and reads rows carrying its own unique `tag`, and asserts by that
// tag — never on a global count and never with a delete-all. This is the shape the
// 7 remaining delete-all specs will be converted to (once the in-flight UX PRs land).
test.describe("data-independent fixtures (example + self-test)", () => {
  test("a uniquely-tagged item is seeded, scoped, and visible on the home screen", async ({ page, tag }) => {
    const uid = await testUserId();
    const title = `Example item ${tag}`;

    const [item] = await supaInsert<{ id: string; title: string }>("items", [
      { user_id: uid, type: "link", title, url: `https://example.com/${tag}`, position: 1, is_read: false },
    ]);
    expect(item?.id).toBeTruthy();

    // Scoped read: exactly one row carries this tag — no assumptions about how many
    // other items exist, so this is safe to run alongside any other test.
    const mine = await supaGet("items", `user_id=eq.${uid}&title=like.*${tag}*&select=id`);
    expect(mine).toHaveLength(1);

    await page.goto("/");
    await expect(page.getByText(title)).toBeVisible({ timeout: 20_000 });
    // No delete-all: the `tag` fixture removes only this test's row in teardown.
  });
});
