import { test, expect, supaInsert, supaPatch, supaGet } from "./_fixtures";

// ─────────────────────────────────────────────────────────────────────────────
// SETTINGS & FEATURE-FLAGS DOMAIN — the Settings screen (profile, TTS voice,
// account, subscription) plus every on-device feature/accessibility/display flag
// and the MCP connector panel, and the global haptics buzz.
//
// Consolidated from: settings · subscription · links-flag · sr-gaps-flag ·
// display-font-size · mcp-connector · haptics. Per-worker isolation (see
// _fixtures.ts). Hooks that mutate the shared worker-user row (voice, payment
// status) are scoped to their describe and RESTORE defaults so they can't leak
// into the audio specs.
// ─────────────────────────────────────────────────────────────────────────────

// ── Settings (profile / TTS voice / account) ───────────────────────────────────
async function setName(uid: string, name: string) {
  // PostgREST returns 2xx with ZERO rows affected on a missing row, so assert one
  // was actually updated rather than running on unseeded state.
  const rows = await supaPatch("users", `id=eq.${uid}`, { name });
  if (rows.length === 0) throw new Error(`setName updated 0 rows — ${uid} missing?`);
}

test.describe("Settings", () => {
  test.beforeEach(async ({ uid }) => {
    await setName(uid, "Test User");
    // Start each test from the default voice, and (crucially) reset AFTER so a
    // voice change here doesn't leak to later specs sharing this worker's user
    // (their app would then load a non-default voice + `&voice=` audio URLs).
    await supaPatch("users", `id=eq.${uid}`, { tts_voice: "male" });
  });
  test.afterEach(async ({ uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { tts_voice: "male" });
  });

  test("Settings is reachable from the bottom nav (no avatar menu needed)", async ({ page }) => {
    await page.goto("/app");
    // The account avatar / user menu has been removed — Settings is a primary tab.
    // Wait for the always-present bottom nav, NOT the collection list (this worker's
    // collection is empty, so the list renders its empty state with no testid).
    const settingsTab = page.getByTestId("tab-settings");
    await expect(settingsTab).toBeVisible({ timeout: 20_000 });
    await settingsTab.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.locator('[data-testid="settings-section-profile"]')).toBeVisible();
  });

  test("changing the display name persists", async ({ page }) => {
    await page.goto("/app/settings");
    const input = page.locator('[data-testid="profile-name-input"]');
    await expect(input).toHaveValue("Test User");

    await input.fill("Roberta Jones");
    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/profile") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await page.click('[data-testid="profile-save"]');
    await saved;
    await expect(page.locator('[data-testid="profile-saved"]')).toBeVisible({ timeout: 4_000 });

    // Survives a reload.
    await page.reload();
    await expect(page.locator('[data-testid="profile-name-input"]')).toHaveValue("Roberta Jones");
  });

  test("Text to speech section offers the Male + Female voices (no voiceName shown)", async ({ page }) => {
    await page.goto("/app/settings");
    const section = page.getByTestId("settings-section-tts");
    await expect(section).toBeVisible();
    await expect(section.getByTestId("tts-voice-male")).toBeVisible();
    await expect(section.getByTestId("tts-voice-female")).toBeVisible();
    await expect(section.getByText("Male", { exact: true })).toBeVisible();
    await expect(section.getByText("Female", { exact: true })).toBeVisible();
    // The concrete voiceName is NOT customer-exposed.
    await expect(section.getByText("Iapetus", { exact: true })).toHaveCount(0);
    await expect(section.getByText("Kore", { exact: true })).toHaveCount(0);
  });

  test("selecting a voice persists server-side (survives a reload / another session)", async ({ page, uid }) => {
    // Reset THIS worker's voice slot to the default first (isolation: a prior run may have set it).
    await supaPatch("users", `id=eq.${uid}`, { tts_voice: "male" });

    await page.goto("/app/settings");
    const male = page.getByTestId("tts-voice-male");
    const female = page.getByTestId("tts-voice-female");
    await expect(male).toHaveAttribute("aria-checked", "true"); // default
    await expect(female).toHaveAttribute("aria-checked", "false");

    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/app/api/profile") && r.request().method() === "PATCH" && r.ok(),
      { timeout: 10_000 }
    );
    await female.click();
    await saved;
    await expect(page.getByTestId("tts-saved")).toBeVisible({ timeout: 4_000 });
    await expect(female).toHaveAttribute("aria-checked", "true");

    // Server-side: the users row now holds the new slot (this is what syncs across devices).
    const rows = await supaGet<{ tts_voice: string }>("users", `id=eq.${uid}&select=tts_voice`);
    expect(rows[0]?.tts_voice).toBe("female");

    // Survives a reload — the section is server-rendered from the DB row, so a fresh
    // load (≈ a different device/session) shows Female selected.
    await page.reload();
    await expect(page.getByTestId("tts-voice-female")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("tts-voice-male")).toHaveAttribute("aria-checked", "false");
  });

  test("Sign off and Delete account are the terminal Account actions", async ({ page }) => {
    await page.goto("/app/settings");
    const signOut = page.getByTestId("settings-signout");
    await expect(signOut).toBeVisible();
    await expect(signOut).toHaveAccessibleName(/sign off/i);

    // The Account actions close the settings list: Sign off, then Delete account
    // as the very last control — the most destructive action, danger-zone-last
    // convention. See DeleteAccountButton + the Privacy Policy's deletion right.
    const controls = page.locator("main button, main [role=button]");
    // Sections render progressively — the count snapshot below is only valid once
    // EVERY async section has mounted its controls. Anchoring on delete-account
    // alone still raced the async subscription + MCP sections (their buttons mount
    // AFTER a fetch, shifting the count → nth(count-2) pointed at the wrong node;
    // flaked ~25% on an idle box). Pin all async content first.
    await expect(page.getByTestId("subscription-status")).toBeVisible();
    await expect(page.getByTestId("mcp-status")).toBeVisible();
    await expect(page.getByTestId("settings-delete-account")).toBeVisible();
    const count = await controls.count();
    await expect(controls.last()).toHaveAttribute("data-testid", "settings-delete-account");
    await expect(controls.nth(count - 2)).toHaveAttribute("data-testid", "settings-signout");
  });
});

// ── Settings → Subscription ─────────────────────────────────────────────────────
// Deterministic subscription UX — drives the REAL DB (patch the worker user's
// payment_status) through derive → /api/subscription → Settings UI, no Stripe.
test.describe("Settings → Subscription", () => {
  // RESTORE payment_status so it can't leave this worker on `free` and break the
  // audio specs (default worker state is 'none' → tier demo → audio on).
  test.afterEach(async ({ uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "none", first_engagement_at: null });
  });

  test("a lapsed (unsubscribed) user sees Free status + a Subscribe button", async ({ page, uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "unsubscribed" });
    await page.goto("/app/settings");
    const section = page.getByTestId("settings-section-subscription");
    await expect(section).toBeVisible({ timeout: 20_000 });
    await expect(section.getByTestId("subscription-status")).toHaveText(/Free/);
    await expect(section.getByTestId("subscription-subscribe")).toBeVisible();
    await expect(section.getByTestId("subscription-unsubscribe")).toHaveCount(0);
  });

  test("a grandfathered gift user shows Complimentary and no Subscribe/Unsubscribe", async ({ page, uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "gift" });
    await page.goto("/app/settings");
    const section = page.getByTestId("settings-section-subscription");
    await expect(section.getByTestId("subscription-status")).toHaveText(/Complimentary/);
    await expect(section.getByTestId("subscription-subscribe")).toHaveCount(0);
    await expect(section.getByTestId("subscription-unsubscribe")).toHaveCount(0);
  });

  test("the trial-ended paywall appears at session start for a free user", async ({ page, uid }) => {
    await supaPatch("users", `id=eq.${uid}`, { payment_status: "unsubscribed" });
    await page.goto("/app/settings");
    // SubscriptionProvider shows the trial-ended popup once per session for a free user.
    await expect(page.getByTestId("paywall-trial")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("paywall-title")).toHaveText("Your trial has ended");
    await page.getByTestId("paywall-dismiss").click();
    await expect(page.getByTestId("paywall-trial")).toHaveCount(0);
  });
});

// ── Settings — FEATURES (Links flag) ───────────────────────────────────────────
// The "Links" feature flag: a Settings → FEATURES toggle (on-device / localStorage,
// default OFF) that gates the link-saving input box at the top of the home screen.
const homeBox = (page: import("@playwright/test").Page) => page.getByPlaceholder(/Paste a link/);

test.describe("Settings — FEATURES section", () => {
  test("renders a FEATURES section with a Links toggle mirroring the Notifications pattern", async ({ page }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-features");
    await expect(section).toBeVisible();
    // Section label sits above the card, like the other Atrium settings sections.
    await expect(page.getByText("Features", { exact: true })).toBeVisible();
    // Row = title + description + on/off switch (the Notifications row anatomy).
    await expect(section.getByText("Articles", { exact: true })).toBeVisible();
    await expect(
      section.getByText("Enables saving articles by link from the home screen")
    ).toBeVisible();
    const toggle = page.getByTestId("feature-toggle-links");
    await expect(toggle).toBeVisible();
    // Default OFF.
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  test("toggling persists on-device across a reload", async ({ page }) => {
    await page.goto("/app/settings");
    const toggle = page.getByTestId("feature-toggle-links");

    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    // Persisted to localStorage — survives a reload with no Save button.
    await page.reload();
    await expect(page.getByTestId("feature-toggle-links")).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("Home — link box gated by the flag", () => {
  test("is ABSENT by default (flag OFF) while the rest of home renders", async ({ page }) => {
    await page.goto("/app");

    // Prove the home screen actually rendered before asserting the box's absence.
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(homeBox(page)).toBeHidden();
  });

  test("is PRESENT once the flag is enabled in Settings", async ({ page }) => {
    // Enable via the real Settings toggle, then go home.
    await page.goto("/app/settings");
    await page.getByTestId("feature-toggle-links").click();
    await expect(page.getByTestId("feature-toggle-links")).toHaveAttribute("aria-checked", "true");

    await page.goto("/app");
    await expect(homeBox(page)).toBeVisible();
    // Rest of home still there.
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
  });
});

// ── Settings — ACCESSIBILITY (Screen reader gaps flag) ─────────────────────────
test.describe("Settings — ACCESSIBILITY section", () => {
  test("renders an ACCESSIBILITY section with a Screen reader gaps toggle mirroring the FEATURES pattern", async ({ page }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-accessibility");
    await expect(section).toBeVisible();
    // Section label sits above the card, like the other Atrium settings sections.
    await expect(page.getByText("Accessibility", { exact: true })).toBeVisible();
    // Row = title + description + on/off switch (the FEATURES row anatomy).
    await expect(section.getByText("Screen reader gaps", { exact: true })).toBeVisible();
    await expect(
      section.getByText(
        "Adds a small silent gap between paragraphs when reading aloud to minimize overlap with accessibility applications"
      )
    ).toBeVisible();
    const toggle = page.getByTestId("accessibility-toggle-sr-gaps");
    await expect(toggle).toBeVisible();
    // Default OFF.
    await expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  test("toggling persists on-device across a reload", async ({ page }) => {
    await page.goto("/app/settings");
    const toggle = page.getByTestId("accessibility-toggle-sr-gaps");

    await expect(toggle).toHaveAttribute("aria-checked", "false");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");

    // Persisted to localStorage — survives a reload with no Save button.
    await page.reload();
    await expect(page.getByTestId("accessibility-toggle-sr-gaps")).toHaveAttribute("aria-checked", "true");
  });
});

// ── Settings — DISPLAY (passage text size) ─────────────────────────────────────
async function seedDisplayPassage(uid: string) {
  const rows = await supaInsert<{ id: string }>("snippets", [
    {
      user_id: uid,
      title: "Sizing Passage",
      body_markdown:
        "First paragraph to read.\n\nSecond paragraph, a little longer than the first one here.",
      position: 1,
      collection_position: 1,
      archival_status: "active",
    },
  ]);
  return rows[0].id;
}

// The rendered passage body opts into the size preference via `.reader-prose`.
const readerBodyPx = (page: import("@playwright/test").Page) =>
  page
    .getByTestId("reader-overlay")
    .getByTestId("snippet-rendered")
    .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

async function openReader(page: import("@playwright/test").Page) {
  await page.goto("/app");
  const card = page.getByTestId("snippet-card-link").first();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await card.click();
  const overlay = page.getByTestId("reader-overlay");
  await expect(overlay).toBeVisible();
  await expect(overlay.getByTestId("snippet-rendered")).toBeVisible();
}

test.describe("Settings — DISPLAY section", () => {
  test("renders a DISPLAY section with an S/M/L/XL text-size control, default Medium", async ({ page }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-display");
    await expect(section).toBeVisible();
    // Section label sits above the card, like the other Atrium settings sections.
    await expect(page.getByText("Display", { exact: true })).toBeVisible();
    // Row = title + description + control (the Features row anatomy).
    await expect(section.getByText("Text size", { exact: true })).toBeVisible();
    await expect(section.getByText("Font size for reading a passage")).toBeVisible();

    // Four discrete steps.
    for (const step of ["small", "medium", "large", "xlarge"]) {
      await expect(section.getByTestId(`font-size-${step}`)).toBeVisible();
    }
    // Default is Medium (the only checked radio on a fresh client).
    await expect(section.getByTestId("font-size-medium")).toHaveAttribute("aria-checked", "true");
    await expect(section.getByTestId("font-size-large")).toHaveAttribute("aria-checked", "false");
  });

  test("choosing a size persists on-device across a reload (no Save button)", async ({ page }) => {
    await page.goto("/app/settings");
    await page.getByTestId("font-size-xlarge").click();
    await expect(page.getByTestId("font-size-xlarge")).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("font-size-medium")).toHaveAttribute("aria-checked", "false");

    await page.reload();
    await expect(page.getByTestId("font-size-xlarge")).toHaveAttribute("aria-checked", "true");
  });
});

test.describe("Passage content scales with the Display setting", () => {
  test("defaults to the Medium (16px) reading size", async ({ page, uid }) => {
    await seedDisplayPassage(uid);
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(16, 0);
  });

  test("choosing Small then XL re-scales the passage body, and Large matches the old 18px", async ({ page, uid }) => {
    await seedDisplayPassage(uid);

    // Small.
    await page.goto("/app/settings");
    await page.getByTestId("font-size-small").click();
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(14, 0);

    // Extra large — bigger than Small.
    await page.goto("/app/settings");
    await page.getByTestId("font-size-xlarge").click();
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(20, 0);

    // Large reproduces the reading size the app had before this control existed.
    await page.goto("/app/settings");
    await page.getByTestId("font-size-large").click();
    await openReader(page);
    expect(await readerBodyPx(page)).toBeCloseTo(18, 0);
  });

  test("the chosen size still applies after a reload of the reading view", async ({ page, uid }) => {
    const id = await seedDisplayPassage(uid);

    await page.goto("/app/settings");
    await page.getByTestId("font-size-xlarge").click();

    // Deep-link straight to the passage (cold route) — the applier sets the var on boot.
    await page.goto(`/app/passages/${id}`);
    const body = page.getByTestId("snippet-rendered");
    await expect(body).toBeVisible({ timeout: 20_000 });
    expect(await body.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))).toBeCloseTo(20, 0);
  });
});

// ── MCP connector panel ────────────────────────────────────────────────────────
test.describe("MCP connector", () => {
  test("Settings shows the connector panel with URL, steps, and status", async ({ page }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-mcp");
    await expect(section).toBeVisible();

    // The server URL a user pastes into their assistant.
    await expect(page.getByTestId("mcp-server-url")).toContainText("/app/api/agents/v1/mcp");

    // Per-client connect steps for all three target assistants.
    const steps = page.getByTestId("mcp-instructions");
    await expect(steps).toContainText("Claude");
    await expect(steps).toContainText("ChatGPT");
    await expect(steps).toContainText("Gemini");

    // A fresh worker user has no OAuth grant yet.
    await expect(page.getByTestId("mcp-status")).toHaveText(/Not connected/);
  });

  test("serves the OAuth authorization-server discovery document", async ({ request }) => {
    const res = await request.get("/app/api/oauth/.well-known/oauth-authorization-server");
    expect(res.ok()).toBeTruthy();

    const meta = await res.json();
    // Dynamic Client Registration + token endpoints, /app-prefixed so remote
    // clients (Claude/ChatGPT/Gemini) can register and exchange codes.
    expect(meta.registration_endpoint).toContain("/app/api/oauth/register");
    expect(meta.token_endpoint).toContain("/app/api/oauth/token");
    expect(meta.authorization_endpoint).toContain("/app/api/oauth/authorize");
  });
});

// ── Haptics (global hard buzz on state-changing taps) ──────────────────────────
// The global "hard on every state-changing tap" haptic (src/lib/haptics.ts +
// HapticsProvider) fires on `click` (the landed tap). navigator.vibrate is
// Android-only and a no-op in headless Chromium, so we STUB it (addInitScript,
// before any app code) to record every pulse into sessionStorage.
const HARD_MS = 8;

async function vibes(page: import("@playwright/test").Page): Promise<number[]> {
  return page.evaluate(() => JSON.parse(sessionStorage.getItem("__vibes") || "[]"));
}
async function clearVibes(page: import("@playwright/test").Page): Promise<void> {
  await page.evaluate(() => sessionStorage.setItem("__vibes", "[]"));
}

test.describe("Haptics — global hard buzz", () => {
  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => {
      const KEY = "__vibes";
      // @ts-expect-error – overriding the (possibly absent) vibrate for the test.
      navigator.vibrate = (ms: number) => {
        const prev = JSON.parse(sessionStorage.getItem(KEY) || "[]");
        prev.push(ms);
        sessionStorage.setItem(KEY, JSON.stringify(prev));
        return true;
      };
    });
  });

  test("a hard buzz fires on a card tap, a button, a menu item and a nav tab — not on inert DOM", async ({ page, uid }) => {
    await supaInsert("items", [
      {
        user_id: uid,
        type: "link",
        title: "Haptic Article",
        url: "https://example.com",
        position: 1,
        collection_position: 1,
        is_read: false,
        archival_status: "active",
      },
    ]);
    await page.goto("/app");
    await expect(page.getByText("Haptic Article")).toBeVisible();
    await clearVibes(page);

    // 1. Tap the card (role="link"). An article opens in a NEW tab, so this page stays.
    await page.getByRole("link", { name: /Article: Haptic Article/ }).click();
    expect(await vibes(page)).toContain(HARD_MS);
    await clearVibes(page);

    // 2. Tap a real <button> — the 3-dots context-menu trigger.
    await page.getByTestId("card-menu-button").click();
    expect(await vibes(page)).toContain(HARD_MS);
    await clearVibes(page);

    // 3. Tap an item INSIDE the menu (role="menuitem").
    await page.getByTestId("card-menu-archive").click();
    expect(await vibes(page)).toContain(HARD_MS);
    await clearVibes(page);

    // 4. A bottom-nav tab (a[href]) — survives the client navigation via sessionStorage.
    await page.getByTestId("tab-settings").click();
    await expect(page).toHaveURL(/\/settings/);
    expect(await vibes(page)).toContain(HARD_MS);
    await clearVibes(page);

    // 5. NEGATIVE: a tap (click) on a plain, non-interactive element must NOT buzz.
    await page.evaluate(() => {
      const d = document.createElement("div");
      d.id = "inert-probe";
      document.body.appendChild(d);
      d.dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0 }));
    });
    expect(await vibes(page)).toEqual([]);
  });
});
