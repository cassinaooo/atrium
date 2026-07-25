import { test, expect, supaInsert } from "./_fixtures";

// ─────────────────────────────────────────────────────────────────────────────
// TYPOGRAPHY / OVERFLOW DOMAIN — reading-body typography (text-wrap:pretty +
// tuned hyphenation) and the "never scrolls horizontally" guards for the home
// and reading screens.
//
// Consolidated from: passage-text-wrap · passage-no-horizontal-scroll ·
// no-horizontal-scroll. Per-worker isolation (see _fixtures.ts).
// ─────────────────────────────────────────────────────────────────────────────

// ── Reading-body typography contract ───────────────────────────────────────────
// The reading body (`.prose.reader-prose`) uses `text-wrap: pretty` and dictionary
// hyphenation (`hyphens: auto`) TUNED with `hyphenate-limit-chars` (7 4 3) — raw
// auto-hyphenation measured too aggressive at narrow widths. These are real
// computed-style assertions on the rendered passage screen (overlay + cold route),
// so they verify globals.css specificity → build → the mounted element.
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
  // (see the "No horizontal scroll in the reading view" describe for why it exists).
  expect(styles.overflowWrap).toBe("break-word");
}

for (const vp of [
  { name: "Fold 6 unfolded (884)", width: 884, height: 1104 },
  { name: "narrow phone (360)", width: 360, height: 780 },
]) {
  test.describe(`Passage typography — ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, isMobile: true, hasTouch: true });

    test("instant overlay body has text-wrap:pretty + tuned hyphenation", async ({ page, uid }) => {
      await seedPassage(uid);

      await page.goto("/app");
      const card = page.getByTestId("snippet-card-link").first();
      await expect(card).toBeVisible({ timeout: 20_000 });
      await card.click();
      const overlay = page.getByTestId("reader-overlay");
      await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();

      assertWrapContract(await readWrapStyles(overlay));
    });

    test("cold-route body has text-wrap:pretty + tuned hyphenation", async ({ page, uid }) => {
      const id = await seedPassage(uid);

      await page.goto(`/app/passages/${id}`);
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

    await page.goto(`/app/passages/${id}/edit`);
    await page.getByTestId("format-preview").click({ timeout: 20_000 });
    const preview = page.getByTestId("snippet-preview");
    await expect(preview).toBeVisible();

    const hyphens = await preview.evaluate((el) => getComputedStyle(el).hyphens);
    expect(hyphens).toBe("manual");
  });
});

// ── No horizontal scroll — reading view (NBSP-run overflow regression) ─────────
// The trigger in the wild was an article whose markdown joins runs of short
// link-words with NON-BREAKING SPACES (U+00A0): the browser treats the whole
// NBSP-joined enumeration as ONE unbreakable word and refuses to wrap it, so
// without an overflow-wrap rule on `.prose` the page scrolls sideways ("segment 37
// overflows"). This reproduces that exact mechanism deterministically.
const NBSP = " ";
const LINKWORDS = [
  "sycophancy", "laziness", "deception", "reward-hacking", "sandbagging",
  "scheming", "hallucination", "overconfidence", "jailbreaking", "prompt-injection",
  "data-leakage", "mode-collapse", "goal-misgeneralization", "specification-gaming",
  "distribution-shift", "self-preservation",
];
const NBSP_RUN = LINKWORDS.map((w) => `[${w}](https://example.com/${w})`).join(`,${NBSP}`);

const OVERFLOW_MD = [
  "This passage reproduces the horizontal-scroll bug with a long enumeration of short link-words joined by non-breaking spaces, which the browser refuses to wrap on its own.",
  `Recent models have at various times exhibited ${NBSP_RUN}, and several other behaviours that researchers continue to study and to argue about at considerable length.`,
  "A normal closing paragraph that should wrap within the viewport like ordinary prose without causing any horizontal overflow whatsoever at any width.",
].join("\n\n");

async function measureReaderOverflow(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const html = document.documentElement;
    const viewportWidth = html.clientWidth;
    const offenders: { tag: string; testid: string; right: number; scrollWidth: number }[] = [];
    document.querySelectorAll("*").forEach((el) => {
      const rect = el.getBoundingClientRect();
      if (rect.right > viewportWidth + 1) {
        offenders.push({
          tag: el.tagName,
          testid: (el as HTMLElement).dataset?.testid ?? "",
          right: Math.round(rect.right),
          scrollWidth: el.scrollWidth,
        });
      }
    });
    return {
      htmlScrollWidth: html.scrollWidth,
      htmlClientWidth: html.clientWidth,
      bodyScrollWidth: document.body.scrollWidth,
      bodyClientWidth: document.body.clientWidth,
      offenders,
    };
  });
}

for (const vp of [
  { name: "Fold 6 unfolded (884)", width: 884, height: 1104 },
  { name: "narrow phone (360)", width: 360, height: 780 },
]) {
  test.describe(`No horizontal scroll in the reading view — ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, isMobile: true, hasTouch: true });

    test("NBSP-joined link runs wrap and never overflow", async ({ page, uid }) => {
      const [{ id }] = await supaInsert<{ id: string }>("snippets", [
        { user_id: uid, title: "Horizontal Scroll Repro", body_markdown: OVERFLOW_MD, position: 1 },
      ]);

      await page.goto(`/app/passages/${id}`);
      await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });

      const m = await measureReaderOverflow(page);
      expect(
        m.offenders,
        `Elements overflowing the ${vp.width}px viewport: ${JSON.stringify(m.offenders, null, 2)}`
      ).toHaveLength(0);
      expect(
        m.htmlScrollWidth,
        `html scrollWidth (${m.htmlScrollWidth}) exceeds clientWidth (${m.htmlClientWidth})`
      ).toBeLessThanOrEqual(m.htmlClientWidth);
      expect(m.bodyScrollWidth).toBeLessThanOrEqual(m.bodyClientWidth);
    });
  });
}

// ── No horizontal scroll — home screen ─────────────────────────────────────────
// Measure overflow at the REAL primary target — Galaxy Z Fold 6 unfolded portrait
// (884×1104, mobile) — not the project's Desktop Chrome default. A
// horizontal-overflow regression only shows at the actual form factor.
test.describe("No horizontal scroll on home screen", () => {
  test.use({ viewport: { width: 884, height: 1104 }, isMobile: true, hasTouch: true });

  test("body and main container have no horizontal overflow", async ({ page }) => {
    await page.goto("/app");

    // Wait for the page to be interactive (nav renders)
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    const overflow = await page.evaluate(() => {
      const body = document.body;
      const html = document.documentElement;

      return {
        bodyScrollWidth: body.scrollWidth,
        bodyClientWidth: body.clientWidth,
        htmlScrollWidth: html.scrollWidth,
        htmlClientWidth: html.clientWidth,
        viewportWidth: window.innerWidth,
      };
    });

    expect(
      overflow.bodyScrollWidth,
      `body scrollWidth (${overflow.bodyScrollWidth}) exceeds clientWidth (${overflow.bodyClientWidth})`
    ).toBeLessThanOrEqual(overflow.bodyClientWidth);

    expect(
      overflow.htmlScrollWidth,
      `html scrollWidth (${overflow.htmlScrollWidth}) exceeds clientWidth (${overflow.htmlClientWidth})`
    ).toBeLessThanOrEqual(overflow.htmlClientWidth);
  });

  test("no element causes horizontal overflow", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });

    // Find any element that overflows the viewport width
    const offenders = await page.evaluate(() => {
      const viewportWidth = document.documentElement.clientWidth;
      const results: { tag: string; id: string; className: string; right: number }[] = [];

      document.querySelectorAll("*").forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.right > viewportWidth + 1) {
          results.push({
            tag: el.tagName,
            id: el.id,
            className: (el as HTMLElement).className?.slice(0, 80) ?? "",
            right: Math.round(rect.right),
          });
        }
      });

      return results;
    });

    expect(
      offenders,
      `Elements extending beyond viewport: ${JSON.stringify(offenders, null, 2)}`
    ).toHaveLength(0);
  });
});
