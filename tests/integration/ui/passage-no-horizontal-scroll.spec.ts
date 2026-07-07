import { test, expect, supaInsert } from "./_fixtures";

// REGRESSION: the passage / snippet reading view must never scroll horizontally,
// whatever the source content throws at it. The trigger in the wild was an article
// (Dario Amodei, "The Adolescence of Technology") whose markdown joins runs of short
// link-words with NON-BREAKING SPACES (U+00A0) — e.g.
//   `…exhibited [sycophancy](u), [laziness](u), [deception](u), …`
// Rendered, that is `<a>sycophancy</a>,&nbsp;<a>laziness</a>,&nbsp;…`: the browser
// treats the whole NBSP-joined enumeration as ONE unbreakable word and refuses to
// wrap it, so without an overflow-wrap rule on `.prose` the line runs off-screen and
// the page scrolls sideways (the reported "segment 37 overflows"). This fixture
// reproduces that exact mechanism deterministically.

const NBSP = " ";
const LINKWORDS = [
  "sycophancy", "laziness", "deception", "reward-hacking", "sandbagging",
  "scheming", "hallucination", "overconfidence", "jailbreaking", "prompt-injection",
  "data-leakage", "mode-collapse", "goal-misgeneralization", "specification-gaming",
  "distribution-shift", "self-preservation",
];
// Short visible words, each a link, joined by ", " + NBSP — an unbreakable run far
// wider than any phone viewport once laid out.
const NBSP_RUN = LINKWORDS.map((w) => `[${w}](https://example.com/${w})`).join(`,${NBSP}`);

const OVERFLOW_MD = [
  "This passage reproduces the horizontal-scroll bug with a long enumeration of short link-words joined by non-breaking spaces, which the browser refuses to wrap on its own.",
  `Recent models have at various times exhibited ${NBSP_RUN}, and several other behaviours that researchers continue to study and to argue about at considerable length.`,
  "A normal closing paragraph that should wrap within the viewport like ordinary prose without causing any horizontal overflow whatsoever at any width.",
].join("\n\n");

async function measureOverflow(page: import("@playwright/test").Page) {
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

// Primary target (Galaxy Z Fold 6 unfolded) and a narrow phone — the narrow case is
// the worst case for an unbreakable run, so it guards the fix at both widths.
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

      await page.goto(`/app/snippets/${id}`);
      await expect(page.getByTestId("seg-1")).toBeVisible({ timeout: 20_000 });

      const m = await measureOverflow(page);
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
