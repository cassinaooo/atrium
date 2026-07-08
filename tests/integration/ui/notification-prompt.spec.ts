import { test, expect, supaInsert } from "./_fixtures";

declare global {
  interface Window {
    __permRequests: number;
  }
}

// Per-type notification settings + the pre-permission explainer.
//
// Real OS-notification delivery is device-only (see notifications.spec.ts); here
// we assert the UI + the permission-timing contract, which IS deterministic:
//   • the explainer's copy + Allow/Deny actions,
//   • that the OS permission prompt fires ONLY on Save/Allow (never on toggle),
//   • the once-per-client Home gating + the conditional Shared-tab surface,
//   • the denied-at-OS recovery guidance (no dead-end).
//
// The gating/timing pure logic is unit-tested in tests/unit/notification-gating.

// Make notification permission deterministic + observable. `state` seeds
// Notification.permission; requestPermission records calls and resolves to
// `afterRequest` (mimicking the user's choice in the OS sheet).
function stubNotifications(state: "default" | "granted" | "denied", afterRequest = state) {
  return `
    (() => {
      let perm = ${JSON.stringify(state)};
      try {
        Object.defineProperty(Notification, "permission", {
          configurable: true,
          get: () => perm,
        });
      } catch {}
      window.__permRequests = 0;
      Notification.requestPermission = async () => {
        window.__permRequests++;
        perm = ${JSON.stringify(afterRequest)};
        return perm;
      };
      // No live push service in CI: stub the subscribe surfaces so Save can
      // complete its subscribe step without a real FCM/autopush endpoint.
      if (typeof PushManager !== "undefined") {
        const endpoint = "https://push.test/" + Math.random().toString(36).slice(2);
        const fake = {
          endpoint, expirationTime: null,
          keys: { p256dh: "test-p256dh", auth: "test-auth" },
          toJSON() { return { endpoint, expirationTime: null, keys: this.keys }; },
          unsubscribe: async () => true,
        };
        PushManager.prototype.getSubscription = async () => null;
        PushManager.prototype.subscribe = async () => fake;
      }
    })();
  `;
}

const dialog = (page: import("@playwright/test").Page) =>
  page.getByTestId("notification-explainer");

test.describe("Pre-permission explainer — Home surface", () => {
  test("traps focus strictly: focus escaping under the scrim is pulled back in", async ({
    page,
    context,
  }) => {
    await context.addInitScript(stubNotifications("default"));
    await page.goto("/app");
    await expect(dialog(page)).toBeVisible();

    // The scrim blocks pointers; strict useFocusTrap must also block FOCUS
    // reaching controls underneath (an Orca session once played audio through
    // the scrim via keyboard focus — screen-reader gap 3). Force focus onto a
    // control under the scrim, exactly what programmatic/AT focus does.
    await page.getByTestId("snippet-card-link").first().focus();
    // Focus must land back inside the dialog, not on the card.
    await expect(page.getByTestId("snippet-card-link").first()).not.toBeFocused();
    const inDialog = await page.evaluate(() =>
      document.querySelector('[data-testid="notification-explainer"]')!.contains(document.activeElement),
    );
    expect(inDialog).toBe(true);
  });

  test("shows once with the verbatim copy + Allow/Deny, then never again", async ({
    page,
    context,
  }) => {
    await context.addInitScript(stubNotifications("default"));
    await page.goto("/app");

    await expect(dialog(page)).toBeVisible();
    await expect(page.getByText("Enable notifications?")).toBeVisible();
    await expect(page.getByText("Shared with me")).toBeVisible();
    await expect(page.getByText("Content sent by friends")).toBeVisible();
    await expect(page.getByRole("button", { name: "Allow" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Deny" })).toBeVisible();

    // Deny dismisses WITHOUT asking the OS.
    await page.getByRole("button", { name: "Deny" }).click();
    await expect(dialog(page)).toBeHidden();
    expect(await page.evaluate(() => window.__permRequests)).toBe(0);

    // Once-per-client: it does not nag again on the Home screen.
    await page.reload();
    // Prove home re-rendered before asserting the dialog stays hidden. (The
    // link-saving box is now behind the default-OFF "Links" flag, so use the
    // always-present compose FAB as the "home loaded" signal.)
    await expect(page.getByTestId("new-snippet-fab")).toBeVisible();
    await expect(dialog(page)).toBeHidden();
  });

  test("Allow proceeds to the real OS permission request", async ({ page, context }) => {
    await context.addInitScript(stubNotifications("default", "granted"));
    await page.goto("/app");

    await expect(dialog(page)).toBeVisible();
    expect(await page.evaluate(() => window.__permRequests)).toBe(0);
    await page.getByRole("button", { name: "Allow" }).click();
    await expect.poll(() => page.evaluate(() => window.__permRequests)).toBe(1);
    await expect(dialog(page)).toBeHidden();
  });
});

test.describe("Settings — Notifications section", () => {
  test("renders a data-driven toggle per type and asks the OS only on Save", async ({
    page,
    context,
  }) => {
    await context.addInitScript(stubNotifications("default", "granted"));
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-notifications");
    await expect(section).toBeVisible();
    // The "Notifications" section label is right-aligned ABOVE the card (not
    // inside it) in the Atrium settings layout.
    await expect(page.getByText("Notifications", { exact: true })).toBeVisible();
    await expect(section.getByText("Shared with me")).toBeVisible();
    await expect(section.getByText("Content sent by friends")).toBeVisible();

    const toggle = page.getByTestId("notif-toggle-shared");
    // Toggling must NOT ask the OS.
    await toggle.click();
    await toggle.click();
    expect(await page.evaluate(() => window.__permRequests)).toBe(0);

    // Save fires the OS prompt exactly once.
    await page.getByTestId("notif-save").click();
    await expect.poll(() => page.evaluate(() => window.__permRequests)).toBe(1);
  });

  test("denied-at-OS shows recovery guidance instead of a silently broken toggle", async ({
    page,
    context,
  }) => {
    await context.addInitScript(stubNotifications("denied"));
    await page.goto("/app/settings");

    await expect(page.getByTestId("settings-section-notifications")).toBeVisible();
    // Guidance surfaces immediately (we already know the OS blocked us); Save has
    // nothing to commit, so it's disabled — never a re-prompt, never a dead end.
    await expect(page.getByTestId("notif-denied-guidance")).toBeVisible();
    await expect(page.getByTestId("notif-save")).toBeDisabled();
    await expect(page.getByTestId("notif-toggle-shared")).toBeVisible();
    expect(await page.evaluate(() => window.__permRequests)).toBe(0);
  });

  test("Save is disabled until the toggles change (mirrors the name field)", async ({
    page,
    context,
  }) => {
    // permission granted → no pending OS ask, so Save is purely change-gated.
    await context.addInitScript(stubNotifications("granted"));
    await page.goto("/app/settings");

    const save = page.getByTestId("notif-save");
    const toggle = page.getByTestId("notif-toggle-shared");

    // Nothing changed yet → disabled.
    await expect(save).toBeDisabled();

    // Flip a toggle → enabled.
    await toggle.click();
    await expect(save).toBeEnabled();

    // Flip back to the saved state → disabled again.
    await toggle.click();
    await expect(save).toBeDisabled();
  });

  test("status line reflects the effective state", async ({ page, context }) => {
    await context.addInitScript(stubNotifications("granted"));
    await page.goto("/app/settings");
    // granted + the default-on pref → "On".
    await expect(page.getByTestId("notif-status")).toHaveAttribute("data-status", "on");
    await expect(page.getByTestId("notif-status")).toContainText("On");
  });

  test("status line shows 'Blocked' when denied at the OS", async ({ page, context }) => {
    await context.addInitScript(stubNotifications("denied"));
    await page.goto("/app/settings");
    await expect(page.getByTestId("notif-status")).toHaveAttribute("data-status", "blocked");
    await expect(page.getByTestId("notif-status")).toContainText("Blocked in device settings");
  });
});

test.describe("Shared-with-me — second, conditional surface", () => {
  test("shows the explainer once when home was seen, not granted, and ≥1 share received", async ({
    page,
    context,
    uid,
  }) => {
    // Precondition: the Home opportunity has already been used on this client.
    await context.addInitScript(`localStorage.setItem("notif.explainer.home.seen", "1");`);
    await context.addInitScript(stubNotifications("denied"));

    await supaInsert("shares", [
      {
        sender_user_id: uid,
        sender_name: "Ana",
        recipient_email: "test@test.com",
        recipient_user_id: uid,
        item_type: "link",
        payload: { title: "The Bitter Lesson", url: "https://example.com" },
        status: "received",
      },
    ]);

    await page.goto("/app/shared");
    await expect(dialog(page)).toBeVisible();
    await expect(page.getByText("Enable notifications?")).toBeVisible();
  });

  test("does NOT show in the shared tab when no share has been received", async ({
    page,
    context,
  }) => {
    await context.addInitScript(`localStorage.setItem("notif.explainer.home.seen", "1");`);
    await context.addInitScript(stubNotifications("denied"));

    await page.goto("/app/shared");
    await expect(page.getByTestId("shared-empty")).toBeVisible();
    await expect(dialog(page)).toBeHidden();
  });
});
