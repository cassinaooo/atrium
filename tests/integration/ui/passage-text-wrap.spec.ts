import { test, expect, supaInsert } from "./_fixtures";

// Passage-screen typography: the reading body (`.prose.reader-prose`) uses
// `text-wrap: pretty` (avoids orphan last lines, smooths the ragged right edge)
// and dictionary hyphenation (`hyphens: auto`) TUNED with `hyphenate-limit-chars`
// — raw auto-hyphenation measured too aggressive at narrow widths (runs of 5+
// consecutive hyphenated lines, 2-char stubs like "in-"). The tuning floor is
// 7-char words, ≥4 chars before the hyphen, ≥3 after.
//
// These are real computed-style assertions on the rendered passage screen (both
// the instant overlay and the cold route), so they verify the whole chain:
// globals.css selector specificity → build pipeline → the element React mounts.
// The CI Chromium actually renders both features (hyphenation dictionaries are
// bundled on Linux; text-wrap:pretty supported since 117), so a green run means
// the real layout engine accepted the declarations, not just that CSS text exists.

const PASSAGE_MD = [
  "Internationalization and interdisciplinary responsibilities have complicated the straightforward administration of universities, a disproportionately anticlimactic denouement.",
  "It was a bright cold day in April, and the clocks were striking thirteen. Winston made for the stairs.",
].join("\n\n");

async function seedPassage(uid: string) {
  const rows = await supaInsert<{ id: string }>("snippets", [
    {
      user_id: uid,
      title: "Typography Contract",
      body_markdown: PASSAGE_MD,
      position: 1,
      collection_position: 1,
      archival_status: "active",
    },
  ]);
  return rows[0].id;
}

type WrapStyles = {
  textWrapStyle: string;
  hyphens: string;
  hyphenateLimitChars: string;
  overflowWrap: string;
};

const readWrapStyles = (
  scope: import("@playwright/test").Page | import("@playwright/test").Locator
): Promise<WrapStyles> =>
  scope.getByTestId("snippet-rendered").evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      textWrapStyle: s.textWrapStyle,
      hyphens: s.hyphens,
      hyphenateLimitChars: (s as CSSStyleDeclaration & {
        hyphenateLimitChars?: string;
      }).hyphenateLimitChars ?? "",
      overflowWrap: s.overflowWrap,
    };
  });

function assertWrapContract(styles: WrapStyles) {
  expect(styles.textWrapStyle).toBe("pretty");
  expect(styles.hyphens).toBe("auto");
  expect(styles.hyphenateLimitChars).toBe("7 4 3");
  // The NBSP-run / long-URL overflow guard must survive the typography change
  // (see passage-no-horizontal-scroll.spec.ts for why it exists).
  expect(styles.overflowWrap).toBe("break-word");
}

for (const vp of [
  { name: "Fold 6 unfolded (884)", width: 884, height: 1104 },
  { name: "narrow phone (360)", width: 360, height: 780 },
]) {
  test.describe(`Passage typography — ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, isMobile: true, hasTouch: true });

    test("instant overlay body has text-wrap:pretty + tuned hyphenation", async ({
      page,
      uid,
    }) => {
      await seedPassage(uid);

      await page.goto("/app");
      const card = page.getByTestId("snippet-card-link").first();
      await expect(card).toBeVisible({ timeout: 20_000 });
      await card.click();
      const overlay = page.getByTestId("reader-overlay");
      await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();

      assertWrapContract(await readWrapStyles(overlay));
    });

    test("cold-route body has text-wrap:pretty + tuned hyphenation", async ({
      page,
      uid,
    }) => {
      const id = await seedPassage(uid);

      await page.goto(`/app/snippets/${id}`);
      await expect(page.getByTestId("snippet-rendered")).toBeVisible({ timeout: 20_000 });

      assertWrapContract(await readWrapStyles(page));
    });
  });
}

// The typography is scoped to the READING body (`.reader-prose`) only — the
// snippet editor's markdown preview keeps plain `.prose` and must NOT pick up
// auto-hyphenation (editing text that re-hyphenates under the caret is jarring).
test.describe("Editor preview is not hyphenated", () => {
  test.use({ viewport: { width: 884, height: 1104 }, isMobile: true, hasTouch: true });

  test("edit-screen preview keeps hyphens off", async ({ page, uid }) => {
    const id = await seedPassage(uid);

    await page.goto(`/app/snippets/${id}/edit`);
    await page.getByTestId("format-preview").click({ timeout: 20_000 });
    const preview = page.getByTestId("snippet-preview");
    await expect(preview).toBeVisible();

    const hyphens = await preview.evaluate((el) => getComputedStyle(el).hyphens);
    expect(hyphens).toBe("manual");
  });
});
