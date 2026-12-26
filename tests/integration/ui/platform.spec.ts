import { test, expect, supaInsert } from "./_fixtures";
import { LEGAL_CONTACT_EMAIL } from "../../../src/lib/legal";

// ─────────────────────────────────────────────────────────────────────────────
// PLATFORM DOMAIN — cross-cutting app chrome & routing: the top bar + loading
// skeletons, the public legal documents + account deletion, the client-error
// boundary, the attribution proxy cookie, route aliases/redirects, and the
// unauthenticated login page.
//
// Consolidated from: nav-loading · legal · instrumentation · attribution-cookie ·
// route-aliases · login. Per-worker isolation (see _fixtures.ts). The login tests
// exercise the REAL unauthenticated flow, so their skip-guard is scoped to their
// own describe (the rest of this file must run under DISABLE_AUTH).
// ─────────────────────────────────────────────────────────────────────────────

// ── Top bar + loading states ────────────────────────────────────────────────────
async function seedNav(uid: string) {
  await supaInsert("items", [
    { user_id: uid, type: "link", title: "Nav Test Link", url: "https://example.com/n", position: 1, is_read: false, archival_status: "active" },
  ]);
  await supaInsert("snippets", [
    { user_id: uid, title: "Nav Test Snippet", body_markdown: "First paragraph.\n\nSecond paragraph.", position: 1, archival_status: "active" },
  ]);
}

test.describe("Top bar + loading states (PR3)", () => {
  test.beforeEach(async ({ uid }) => {
    await seedNav(uid);
  });

  test("the top bar no longer shows the 'Reader' word-mark", async ({ page }) => {
    await page.goto("/app");
    await expect(page.getByTestId("tab-active")).toBeVisible({ timeout: 20_000 });
    // The app header is the first <nav>; it must not contain the old title.
    const header = page.locator("nav").first();
    await expect(header).not.toContainText("Reader");
    await expect(page.getByRole("heading", { name: "Reader" })).toHaveCount(0);
  });

  test("the snippet screen shows a back button that returns to the list", async ({ page }) => {
    await page.goto("/app");
    const card = page.getByTestId("snippet-card-link").first();
    await expect(card).toBeVisible({ timeout: 20_000 });
    await card.click();

    await expect(page).toHaveURL(/\/passages\/[0-9a-f-]+$/, { timeout: 20_000 });
    const back = page.getByTestId("back-button");
    await expect(back).toBeVisible();

    await back.click();
    await expect(page).toHaveURL(/\/app$/, { timeout: 10_000 });
  });

  test("the list shows a skeleton while data is loading", async ({ page, context }) => {
    // Delay the items fetch so the loading skeleton is observable. Use
    // `context.route` (NOT `page.route`): once the service worker controls the
    // page it serves /api/items network-first, and a `page.route` delay never
    // reaches the SW's OWN fetch (only context.route does — same gotcha the
    // offline specs rely on). Delaying at the context level applies whether or
    // not the SW is in control, so the skeleton is observable either way.
    await context.route("**/api/items**", async (route) => {
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });

    await page.goto("/app");
    // Skeleton appears before the data resolves…
    const skeleton = page.getByTestId("list-skeleton");
    await expect(skeleton).toBeVisible({ timeout: 20_000 });
    // …driven by the dialed-up `skeleton-pulse` animation, not Tailwind's stock
    // `animate-pulse` (verifies the custom CSS actually compiled + applied), and
    // anchored to the document-timeline origin (startTime 0) by SkeletonPulseSync
    // so the loading.tsx → client-list handoff doesn't restart the pulse.
    const pulse = await skeleton
      .locator(":scope > div")
      .first()
      .evaluate((el) => {
        const a = el.getAnimations().find(
          (x) => (x as CSSAnimation).animationName === "skeleton-pulse",
        );
        return { name: (a as CSSAnimation)?.animationName, startTime: a?.startTime };
      });
    expect(pulse.name).toBe("skeleton-pulse");
    expect(pulse.startTime).toBe(0);
    // …then the real card replaces it.
    await expect(page.getByTestId("item-card").first()).toBeVisible({ timeout: 20_000 });
    await expect(skeleton).toHaveCount(0);
  });
});

// ── Legal documents + account deletion ──────────────────────────────────────────
// The legal documents are PUBLIC routes in the app (/app/privacy, /app/terms) and
// must be reachable, and the Settings surface must link them. (The login-page legal
// links are guarded structurally in tests/unit/legal.test.ts — under DISABLE_AUTH
// /app/login redirects to home.)
test.describe("legal documents", () => {
  test("Privacy Policy is reachable and grounded in the real system", async ({ page }) => {
    await page.goto("/app/privacy");
    await expect(page.getByRole("heading", { name: /Privacy Policy/i })).toBeVisible();
    // Contact + LGPD framing + the real subprocessors. `.first()` — several of
    // these appear more than once in the document (strict mode otherwise fails).
    await expect(page.getByText(LEGAL_CONTACT_EMAIL).first()).toBeVisible();
    await expect(page.getByText(/LGPD/).first()).toBeVisible();
    await expect(page.getByText(/Google/).first()).toBeVisible();
    await expect(page.getByText(/PostHog/).first()).toBeVisible();
    await expect(page.getByText(/Sentry/).first()).toBeVisible();
  });

  test("Terms of Service is reachable", async ({ page }) => {
    await page.goto("/app/terms");
    await expect(page.getByRole("heading", { name: /Terms of Service/i })).toBeVisible();
    // Brazil governing law.
    await expect(page.getByText(/Brazil/)).toBeVisible();
  });
});

test.describe("Settings surfaces the legal documents and account deletion", () => {
  test("links Privacy Policy and Terms from Settings", async ({ page }) => {
    await page.goto("/app/settings");
    const privacy = page.getByRole("link", { name: /Privacy Policy/i });
    const terms = page.getByRole("link", { name: /Terms of Service/i });
    await expect(privacy).toBeVisible();
    await expect(terms).toBeVisible();
    await expect(privacy).toHaveAttribute("href", /\/privacy$/);
    await expect(terms).toHaveAttribute("href", /\/terms$/);
  });

  test("offers a self-serve delete-account control gated behind a confirm", async ({ page }) => {
    await page.goto("/app/settings");
    const del = page.getByTestId("settings-delete-account");
    await expect(del).toBeVisible();
    // Opening it must ask for confirmation before doing anything destructive.
    // Cancel here — we must NOT delete this worker's shared seed user (later specs
    // in this worker depend on it). Real deletion is covered by the mocked API test.
    await del.click();
    // The shared confirm modal is an alertdialog (see ConfirmDialog).
    const dialog = page.getByTestId("confirm-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("role", "alertdialog");
    await expect(
      dialog.getByText(/permanent|cannot be undone|delete/i).first(),
    ).toBeVisible();
    await dialog.getByTestId("confirm-dialog-cancel").click();
    await expect(dialog).toBeHidden();
  });
});

// ── Client instrumentation (error boundary) ────────────────────────────────────
// The telemetry vendors are gated on env/keys and no-op locally, so beacons aren't
// observable here. What IS observable end-to-end is the error boundary: /dev/crash
// (a diagnostic route that throws on render, 404s in prod) renders the recoverable
// fallback. This one navigation also proves the instrumentation chrome boots cleanly.
test.describe("client instrumentation", () => {
  test("error boundary catches a render crash and offers recovery", async ({ page }) => {
    await page.goto("/app/dev/crash");
    await expect(page.getByText("Something went wrong")).toBeVisible();
    await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });
});

// ── Attribution proxy cookie ────────────────────────────────────────────────────
// A visit carrying utm_*/ref/code must set the atrium_attr cookie (last-touch
// overwrite) without disturbing rendering; a plain visit must leave it alone.
const COOKIE = "atrium_attr";

async function attrCookie(context: { cookies(): Promise<{ name: string; value: string }[]> }) {
  const all = await context.cookies();
  const c = all.find((x) => x.name === COOKIE);
  return c ? JSON.parse(decodeURIComponent(c.value)) : null;
}

test.describe("Attribution proxy cookie", () => {
  test("param-bearing visit sets the attribution cookie; later touch overwrites it", async ({ page, context }) => {
    await page.goto("/app/?utm_source=e2e-src&utm_campaign=e2e-camp&ref=e2e-ref&code=e2e-code");
    await expect(page.getByTestId("tab-active")).toBeVisible(); // page rendered normally

    let attr = await attrCookie(context);
    expect(attr).toMatchObject({
      utm_source: "e2e-src",
      utm_campaign: "e2e-camp",
      ref: "e2e-ref",
      code: "e2e-code",
    });

    // Last touch wins: a later param-bearing visit replaces the whole capture.
    await page.goto("/app/settings?utm_source=e2e-later");
    attr = await attrCookie(context);
    expect(attr.utm_source).toBe("e2e-later");
    expect(attr.ref).toBeUndefined();

    // A plain navigation leaves the captured attribution untouched.
    await page.goto("/app/");
    attr = await attrCookie(context);
    expect(attr.utm_source).toBe("e2e-later");
  });

  test("plain visit sets no attribution cookie", async ({ page, context }) => {
    await page.goto("/app/");
    await expect(page.getByTestId("tab-active")).toBeVisible();
    expect(await attrCookie(context)).toBeNull();
  });
});

// ── Route aliases / legacy redirects ────────────────────────────────────────────
// Passages live at /passages (short alias /p, accepting short_id or uuid), the
// inbox at /inbox (short alias /i), and legacy /snippets + /shared URLs redirect in.
test.describe("Route aliases", () => {
  test("legacy /snippets/[id] redirects to /passages/[id] and renders", async ({ page, uid }) => {
    const [snip] = await supaInsert<{ id: string }>("snippets", [
      { user_id: uid, title: "Alias Passage", body_markdown: "One.\n\nTwo." },
    ]);

    await page.goto(`/app/snippets/${snip.id}`);
    await expect(page).toHaveURL(new RegExp(`/app/passages/${snip.id}`));
    await expect(page.getByText("Alias Passage").first()).toBeVisible();
  });

  test("/p/<short_id> opens the passage", async ({ page, uid }) => {
    const shortId = `st${Date.now().toString(36)}`;
    await supaInsert("snippets", [
      { user_id: uid, title: "Short Link Passage", body_markdown: "Body.", short_id: shortId },
    ]);

    await page.goto(`/app/p/${shortId}`);
    await expect(page.getByText("Short Link Passage").first()).toBeVisible();
  });

  test("new passages get a short_id minted at create", async ({ page, uid }) => {
    void uid; // clean slate
    await page.goto("/app/");
    const res = await page.request.post("/app/api/snippets", {
      data: { title: "Minted", body_markdown: "Hello." },
    });
    expect(res.ok()).toBeTruthy();
    const { snippet } = await res.json();
    expect(snippet.short_id).toMatch(/^[a-zA-Z0-9_-]{5,}$/);
  });

  test("legacy /shared redirects to /inbox; /i is the shorthand", async ({ page }) => {
    await page.goto("/app/shared");
    await expect(page).toHaveURL(/\/app\/inbox$/);
    await expect(page.getByTestId("tab-shared")).toBeVisible();

    await page.goto("/app/i");
    await expect(page).toHaveURL(/\/app\/inbox$/);
  });

  test("bottom-nav Inbox tab points at /inbox", async ({ page }) => {
    await page.goto("/app/");
    await page.getByTestId("tab-shared").click();
    await expect(page).toHaveURL(/\/app\/inbox$/);
  });
});

// ── Login page (unauthenticated) ────────────────────────────────────────────────
// These verify the UNAUTHENTICATED state — meaningless under DISABLE_AUTH=true
// (every visitor is a valid session, so /login redirects away). Probe /api/items:
// 200 ⇒ DISABLE_AUTH is on ⇒ skip. Scoped to THIS describe so the rest of the
// platform suite still runs.
test.describe("Login page", () => {
  test.beforeAll(async ({ request }) => {
    const res = await request.get("/app/api/items");
    test.skip(
      res.status() === 200,
      "Server is running with DISABLE_AUTH=true; login tests are not applicable",
    );
  });

  test("renders the sign-in form with the Google button", async ({ page }) => {
    await page.goto("/app/login");

    await expect(page.getByText("Atrium", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: /A quiet place to read/i })).toBeVisible();
    await expect(page.getByText(/Save what you mean to read/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Continue with Google/i })).toBeVisible();
  });

  test("redirects unauthenticated users from / to /login", async ({ page }) => {
    await page.goto("/app");
    await page.waitForURL(/\/login/);
    await expect(page).toHaveURL(/\/login/);
  });
});

// ── Login page (signed-in back-nav) ─────────────────────────────────────────────
// Browser-back from a deep-link landing (share /i/<short> → login → passage)
// re-visits /login?callbackUrl=… WITH a session. That must land HOME — honoring
// the callbackUrl would forward-loop the user straight back to the passage they
// pressed Back to leave. (The MCP OAuth resume, callbackUrl=/api/oauth/…, is the
// one signed-in case that still follows the callback.) Runs under DISABLE_AUTH
// (every visitor has a session).
test.describe("Login page — signed-in visits go home", () => {
  test("a plain signed-in /login visit lands on home", async ({ page }) => {
    await page.goto("/app/login");
    await page.waitForURL(/\/app\/?$/, { timeout: 10_000 });
  });

  test("a signed-in /login visit with a deep-link callbackUrl lands on home, not the callback", async ({ page }) => {
    await page.goto("/app/login?callbackUrl=%2Fpassages%2Fabc");
    await page.waitForURL(/\/app\/?$/, { timeout: 10_000 });
    expect(page.url()).not.toContain("/passages");
  });

  test("a signed-in /login visit with a share-link callbackUrl lands on the Inbox", async ({ page }) => {
    await page.goto("/app/login?callbackUrl=%2Fi%2Fabc1234");
    await page.waitForURL(/\/app\/inbox$/, { timeout: 10_000 });
  });
});
