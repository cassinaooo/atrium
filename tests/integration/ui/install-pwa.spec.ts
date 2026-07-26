import { test, expect, supaInsert, pace } from "./_fixtures";
import * as fs from "fs";
import * as path from "path";

declare global {
  interface Window {
    __nativePrompts: number;
  }
}

// PWA install prompt — the FIRST-PAUSE trigger, boot cadence, permanent denial,
// already-installed suppression, the Settings re-trigger, and the invariant that
// the notification explainer never shows on Home.
//
// The trigger moved: we ask to install after the user presses PAUSE for the first
// time (an engaged moment), NOT on Home render — so the first Home render stays
// calm. Every auto-prompt test therefore plays a passage and pauses first via
// `openPlayPause` before asserting the prompt.
//
// Real install is platform-/engagement-gated and device-only (the native chooser
// never opens headless), so — exactly like notifications.spec — we assert the UI +
// the gating CONTRACT, which IS deterministic. The pure 48h/deny/installed rules
// are unit-tested in tests/unit/install-gating; here we drive the wired flow by
// STUBBING `beforeinstallprompt`.
//
// A tiny silent clip stands in for TTS audio so playback reaches a real "playing"
// state headlessly (same fixture continue-playback.spec uses).
const AUDIO = fs.readFileSync(path.resolve(__dirname, "fixtures/silence.m4a"));

async function stubTts(page: import("@playwright/test").Page) {
  await page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, async (r) => {
    await r.fulfill({ status: 200, contentType: "audio/mp4", body: AUDIO });
  });
}

// A passage on Home so the reader overlay (where BootPrompts stays mounted under
// it) can be opened and played.
async function seedPassage(uid: string) {
  await supaInsert("snippets", [
    {
      user_id: uid,
      title: "Install Passage",
      body_markdown: "A first paragraph to read aloud.\n\nA second, slightly longer paragraph.",
      position: 1,
      collection_position: 1,
      archival_status: "active",
    },
  ]);
}

// Open a passage from Home, start playback, then press PAUSE — arming the
// first-pause install trigger. Home (and BootPrompts) stay mounted under the
// reader overlay throughout, so the install prompt can surface.
async function openPlayPause(page: import("@playwright/test").Page) {
  await page.getByTestId("snippet-card-link").first().click();
  await expect(page.getByTestId("reader-overlay")).toBeVisible();
  await page.getByTestId("snippet-play").click();
  await expect(page.getByTestId("mini-player")).toBeVisible({ timeout: 20_000 });
  const miniPlay = page.getByTestId("mini-play");
  // Wait until it is actually PLAYING (button offers "Pause") so the toggle pauses.
  await expect(miniPlay).toHaveAttribute("aria-label", "Pause", { timeout: 20_000 });
  // delay:40 = a human press. The docked player is pointer-only (tabIndex=-1),
  // and an INSTANT click matches TalkBack's injected-tap shape — the round-10
  // AT-click router suppresses those on the player (they're misdirected
  // paragraph taps on device). A sighted finger always presses ≥50ms.
  await miniPlay.click({ delay: 40 });
}

// Stub: fire a fake beforeinstallprompt SYNCHRONOUSLY the moment the app attaches
// its listener (registerInstall, pre-hydration), so the deferred event is captured
// before React evaluates BootPrompts — deterministic, no race. `prompt()` counts
// real native prompts; `userChoice` resolves to the chosen `outcome`.
//
// Headless Chromium reports Notification.permission==="denied", so the notification
// explainer is naturally suppressed here anyway — but the explainer no longer shows
// on Home regardless (it moved to the Inbox). The last test stubs permission
// "default" to prove Home stays explainer-free even when it once WOULD have shown.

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

test.describe("Install prompt — first-pause trigger", () => {
  // Every test here runs a real play→pause journey as its trigger — the short
  // lead-in beat (pace) is what makes that journey cheap. No speed: 0.5s fixture.
  test.beforeEach(async ({ context }) => {
    await pace(context);
  });

  test("does NOT show on the first Home render; appears only after the first pause", async ({
    page,
    context,
    uid,
  }) => {
    await context.addInitScript(stubBeforeInstallPrompt());
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    // Calm first Home render: installable, but no prompt until the user pauses.
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(installPrompt(page)).toBeHidden();

    // Play a passage and press pause → the install invite appears.
    await openPlayPause(page);
    await expect(installPrompt(page)).toBeVisible();
    await expect(installPrompt(page)).toHaveAttribute("data-method", "native");
    await expect(page.getByTestId("install-accept")).toBeVisible();
    await expect(page.getByTestId("install-dismiss")).toBeVisible();
    // No native chooser opened just by showing our invite.
    expect(await page.evaluate(() => window.__nativePrompts)).toBe(0);
  });

  test("does NOT show when already running standalone (installed), even after a pause", async ({
    page,
    context,
    uid,
  }) => {
    await context.addInitScript(STUB_STANDALONE);
    await context.addInitScript(stubBeforeInstallPrompt());
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await openPlayPause(page);
    await expect(installPrompt(page)).toBeHidden();
  });

  test("Install accepted → records installed, never auto-prompts again", async ({
    page,
    context,
    uid,
  }) => {
    await context.addInitScript(stubBeforeInstallPrompt("accepted"));
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await openPlayPause(page);
    await page.getByTestId("install-accept").click();
    // Our button replayed the captured event → exactly one native prompt.
    await expect.poll(() => page.evaluate(() => window.__nativePrompts)).toBe(1);
    await expect(installPrompt(page)).toBeHidden();

    // State is "installed" now → even a fresh pause never re-prompts.
    await context.addInitScript(seedInstallState({ outcome: "installed", dismissedAt: null }));
    await page.goto("/app");
    await openPlayPause(page);
    await expect(installPrompt(page)).toBeHidden();
  });

  test("cancelling the native chooser is a permanent deny", async ({ page, context, uid }) => {
    await context.addInitScript(stubBeforeInstallPrompt("dismissed"));
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await openPlayPause(page);
    await page.getByTestId("install-accept").click();
    await expect(installPrompt(page)).toBeHidden();

    // Permanent: even a fresh launch + pause doesn't re-prompt.
    await context.addInitScript(seedInstallState({ outcome: "denied", dismissedAt: null }));
    await page.goto("/app");
    await openPlayPause(page);
    await expect(installPrompt(page)).toBeHidden();
  });

  test("'Not now' dismiss hides it; still hidden after a pause within the 48h cooldown", async ({
    page,
    context,
    uid,
  }) => {
    await context.addInitScript(stubBeforeInstallPrompt());
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await openPlayPause(page);
    await page.getByTestId("install-dismiss").click();
    await expect(installPrompt(page)).toBeHidden();

    // A reboot 1h later: still inside the 48h cooldown → a pause doesn't re-show it.
    await context.addInitScript(seedInstallState({ outcome: "dismissed", dismissedAt: Date.now() - HOUR }));
    await page.goto("/app");
    await openPlayPause(page);
    await expect(installPrompt(page)).toBeHidden();
  });

  test("a dismiss older than 48h re-shows on the next pause", async ({ page, context, uid }) => {
    await context.addInitScript(seedInstallState({ outcome: "dismissed", dismissedAt: Date.now() - 49 * HOUR }));
    await context.addInitScript(stubBeforeInstallPrompt());
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    // Cooldown elapsed → the prompt shows again, but still only after a pause.
    await expect(installPrompt(page)).toBeHidden();
    await openPlayPause(page);
    await expect(installPrompt(page)).toBeVisible();
  });

  test("a prior explicit denial is never re-prompted, even after a pause", async ({
    page,
    context,
    uid,
  }) => {
    await context.addInitScript(seedInstallState({ outcome: "denied", dismissedAt: null }));
    await context.addInitScript(stubBeforeInstallPrompt());
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await openPlayPause(page);
    await expect(installPrompt(page)).toBeHidden();
  });

  test("Home never shows the notification explainer — even installable, undecided, and paused", async ({
    page,
    context,
    uid,
  }) => {
    // Both WOULD have been eligible under the old on-boot design; now install is
    // the only Home prompt (notifications moved to the Inbox), and it waits for the
    // pause. The explainer must never appear on Home.
    await context.addInitScript(STUB_NOTIF_DEFAULT);
    await context.addInitScript(stubBeforeInstallPrompt());
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await expect(notifExplainer(page)).toBeHidden();
    await openPlayPause(page);
    await expect(installPrompt(page)).toBeVisible();
    await expect(notifExplainer(page)).toBeHidden();

    await page.getByTestId("install-dismiss").click();
    await expect(installPrompt(page)).toBeHidden();
    await expect(notifExplainer(page)).toBeHidden();
  });
});

test.describe("Install prompt — iOS Safari guide", () => {
  test.use({ userAgent: IOS_SAFARI });

  test("shows the Add-to-Home-Screen steps after a pause; 'Don't show again' is a permanent deny", async ({
    page,
    uid,
  }) => {
    // No beforeinstallprompt on iOS — the guide is the method. Still first-pause-gated.
    await stubTts(page);
    await seedPassage(uid);
    await page.goto("/app");

    await openPlayPause(page);
    await expect(installPrompt(page)).toBeVisible();
    await expect(installPrompt(page)).toHaveAttribute("data-method", "ios-guide");
    await expect(page.getByTestId("install-ios-steps")).toBeVisible();
    await expect(page.getByText("Add to Home Screen")).toBeVisible();

    // Permanent decline.
    await page.getByTestId("install-deny").click();
    await expect(installPrompt(page)).toBeHidden();

    // A fresh launch + pause: state is "denied" → no re-prompt.
    await page.goto("/app");
    await openPlayPause(page);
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

// ── PWA installability (manifest + service worker) — folded from pwa-installable ─
test.describe("PWA installability", () => {
  test("manifest.json has required fields and valid icon sizes", async ({ request }) => {
    const res = await request.get("/app/manifest.json");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("application/json");

    const manifest = await res.json();
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.display).toMatch(/^(standalone|fullscreen|minimal-ui)$/);
    expect(Array.isArray(manifest.icons)).toBe(true);

    const sizes: number[] = manifest.icons.map(
      (i: { sizes: string }) => parseInt(i.sizes.split("x")[0], 10)
    );
    expect(sizes.some((s) => s >= 192)).toBe(true);
    expect(sizes.some((s) => s >= 512)).toBe(true);
  });

  test("manifest icons are reachable with correct content type", async ({ request }) => {
    const manifestRes = await request.get("/app/manifest.json");
    const manifest = await manifestRes.json();

    const seen = new Set<string>();
    for (const icon of manifest.icons as Array<{ src: string }>) {
      if (seen.has(icon.src)) continue;
      seen.add(icon.src);

      const res = await request.get(icon.src);
      expect(res.status(), `icon ${icon.src} should return 200`).toBe(200);
      expect(
        res.headers()["content-type"],
        `icon ${icon.src} should be image/png`
      ).toContain("image/png");
    }
  });

  test("service worker registers on the home page", async ({ page }) => {
    await page.goto("/app");
    await page.waitForLoadState("networkidle");

    const registered = await page.evaluate(async () => {
      if (!("serviceWorker" in navigator)) return false;
      await navigator.serviceWorker.ready;
      const reg = await navigator.serviceWorker.getRegistration("/app");
      return !!reg;
    });

    expect(registered).toBe(true);
  });
});
