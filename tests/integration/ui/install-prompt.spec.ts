import { test, expect } from "./_fixtures";

declare global {
  interface Window {
    __nativePrompts: number;
  }
}

// PWA install prompt — boot cadence, permanent denial, already-installed
// suppression, the Settings re-trigger, and the no-collision invariant with the
// notification explainer.
//
// Real install is platform-/engagement-gated and device-only (the native chooser
// never opens headless), so — exactly like notifications.spec — we assert the UI +
// the gating CONTRACT, which IS deterministic. The pure 48h/deny/installed rules
// are unit-tested in tests/unit/install-gating; here we drive the wired flow by
// STUBBING `beforeinstallprompt`.
//
// Stub: fire a fake beforeinstallprompt SYNCHRONOUSLY the moment the app attaches
// its listener (registerInstall, pre-hydration), so the deferred event is captured
// before React evaluates BootPrompts — deterministic, no race. `prompt()` counts
// real native prompts; `userChoice` resolves to the chosen `outcome`.
//
// Headless Chromium reports Notification.permission==="denied", so the notification
// explainer is naturally suppressed in these install-focused tests (it only shows
// while "default"). The collision test stubs permission="default" to make BOTH
// eligible and prove install wins with no stacking.

const IOS_SAFARI =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

function stubBeforeInstallPrompt(outcome: "accepted" | "dismissed" = "accepted") {
  return `
    (() => {
      window.__nativePrompts = 0;
      const makeEvent = () => {
        const e = new Event("beforeinstallprompt");
        e.preventDefault = () => {};
        e.prompt = async () => { window.__nativePrompts++; };
        Object.defineProperty(e, "userChoice", {
          configurable: true,
          value: Promise.resolve({ outcome: ${JSON.stringify(outcome)}, platform: "web" }),
        });
        return e;
      };
      const realAdd = window.addEventListener.bind(window);
      window.addEventListener = function (type, listener, opts) {
        realAdd(type, listener, opts);
        // Fire right after the app's handler is attached → deferred event captured
        // synchronously, before BootPrompts evaluates.
        if (type === "beforeinstallprompt") window.dispatchEvent(makeEvent());
      };
    })();
  `;
}

// Seed the persisted install-prompt state (the cadence/deny machine).
function seedInstallState(state: { outcome: string; dismissedAt: number | null }) {
  return `try { localStorage.setItem("install.state", ${JSON.stringify(JSON.stringify(state))}); } catch {}`;
}

// Force display-mode: standalone (running as an installed PWA).
const STUB_STANDALONE = `
  (() => {
    const real = window.matchMedia.bind(window);
    window.matchMedia = (q) =>
      /display-mode:\\s*standalone/.test(q)
        ? { matches: true, media: q, onchange: null, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent() { return false; } }
        : real(q);
  })();
`;

// Make notification permission "default" so the explainer is ALSO eligible.
const STUB_NOTIF_DEFAULT = `
  (() => {
    try { Object.defineProperty(Notification, "permission", { configurable: true, get: () => "default" }); } catch {}
    Notification.requestPermission = async () => "default";
  })();
`;

const HOUR = 60 * 60 * 1000;
const installPrompt = (page: import("@playwright/test").Page) => page.getByTestId("install-prompt");
const notifExplainer = (page: import("@playwright/test").Page) => page.getByTestId("notification-explainer");

test.describe("Install prompt — Home / boot", () => {
  test("shows when installable, with Install + Not now", async ({ page, context }) => {
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app");

    await expect(installPrompt(page)).toBeVisible();
    await expect(installPrompt(page)).toHaveAttribute("data-method", "native");
    await expect(page.getByTestId("install-accept")).toBeVisible();
    await expect(page.getByTestId("install-dismiss")).toBeVisible();
    // No native chooser opened just by showing our invite.
    expect(await page.evaluate(() => window.__nativePrompts)).toBe(0);
  });

  test("does NOT show when already running standalone (installed)", async ({ page, context }) => {
    await context.addInitScript(STUB_STANDALONE);
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app");

    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();
  });

  test("Install accepted → records installed, never auto-prompts again", async ({ page, context }) => {
    await context.addInitScript(stubBeforeInstallPrompt("accepted"));
    await page.goto("/app");

    await page.getByTestId("install-accept").click();
    // Our button replayed the captured event → exactly one native prompt.
    await expect.poll(() => page.evaluate(() => window.__nativePrompts)).toBe(1);
    await expect(installPrompt(page)).toBeHidden();

    // Next boot: state is "installed" → no prompt.
    await page.reload();
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();
  });

  test("cancelling the native chooser is a permanent deny", async ({ page, context }) => {
    await context.addInitScript(stubBeforeInstallPrompt("dismissed"));
    await page.goto("/app");

    await page.getByTestId("install-accept").click();
    await expect(installPrompt(page)).toBeHidden();

    // Permanent: even a fresh boot doesn't re-prompt.
    await page.reload();
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();
  });

  test("'Not now' dismiss re-shows only after the 48h cooldown", async ({ page, context }) => {
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app");

    await page.getByTestId("install-dismiss").click();
    await expect(installPrompt(page)).toBeHidden();

    // A reboot 1h later: still inside the 48h cooldown → no prompt.
    await context.addInitScript(seedInstallState({ outcome: "dismissed", dismissedAt: Date.now() - HOUR }));
    await page.reload();
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();

    // A reboot 49h after the dismiss: cooldown elapsed → shows again.
    await context.addInitScript(seedInstallState({ outcome: "dismissed", dismissedAt: Date.now() - 49 * HOUR }));
    await page.reload();
    await expect(installPrompt(page)).toBeVisible();
  });

  test("a prior explicit denial is never re-prompted", async ({ page, context }) => {
    await context.addInitScript(seedInstallState({ outcome: "denied", dismissedAt: null }));
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app");

    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();
  });

  test("install + notification prompts never collide — install wins, no back-to-back", async ({ page, context }) => {
    // BOTH eligible: notification permission "default" + an installable client.
    await context.addInitScript(STUB_NOTIF_DEFAULT);
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app");

    // Exactly one prompt: install. The notification explainer must NOT be stacked.
    await expect(installPrompt(page)).toBeVisible();
    await expect(notifExplainer(page)).toBeHidden();

    // Closing install must NOT immediately surface the notification explainer
    // (no back-to-back popups in the same launch).
    await page.getByTestId("install-dismiss").click();
    await expect(installPrompt(page)).toBeHidden();
    await expect(notifExplainer(page)).toBeHidden();
  });
});

test.describe("Install prompt — iOS Safari guide", () => {
  test.use({ userAgent: IOS_SAFARI });

  test("shows the Add-to-Home-Screen steps; 'Don't show again' is a permanent deny", async ({ page, context }) => {
    // No beforeinstallprompt on iOS — the guide is the method.
    await page.goto("/app");

    await expect(installPrompt(page)).toBeVisible();
    await expect(installPrompt(page)).toHaveAttribute("data-method", "ios-guide");
    await expect(page.getByTestId("install-ios-steps")).toBeVisible();
    await expect(page.getByText("Add to Home Screen")).toBeVisible();

    // Permanent decline.
    await page.getByTestId("install-deny").click();
    await expect(installPrompt(page)).toBeHidden();

    await page.reload();
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();
  });
});

test.describe("Install prompt — Settings entry", () => {
  test("App section re-triggers the install flow on demand", async ({ page, context }) => {
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-install");
    await expect(section).toBeVisible();
    await expect(page.getByText("App", { exact: true })).toBeVisible();

    await page.getByTestId("install-open").click();
    await expect(installPrompt(page)).toBeVisible();
    await expect(installPrompt(page)).toHaveAttribute("data-method", "native");
  });

  test("works even after a permanent denial (bypasses the gate)", async ({ page, context }) => {
    await context.addInitScript(seedInstallState({ outcome: "denied", dismissedAt: null }));
    await context.addInitScript(stubBeforeInstallPrompt());
    await page.goto("/app/settings");

    // Denied suppresses the AUTO prompt, but the manual Settings button still works.
    await expect(page.getByTestId("install-open")).toBeVisible();
    await page.getByTestId("install-open").click();
    await expect(installPrompt(page)).toBeVisible();
  });

  test("shows an 'Installed' status when running standalone", async ({ page, context }) => {
    await context.addInitScript(STUB_STANDALONE);
    await page.goto("/app/settings");

    await expect(page.getByTestId("settings-section-install")).toBeVisible();
    await expect(page.getByTestId("install-status")).toContainText("Installed");
    await expect(page.getByTestId("install-open")).toBeHidden();
  });
});
