---
name: project-notification-settings
description: Per-type notification settings + pre-permission explainer (PR #99); OS re-permission constraint, no deep-link, where the once-per-client flag lives
metadata:
  type: project
---

Per-type notification settings + a pre-permission explainer, layered on the existing Web Push seam (see [[project-sharing.md]] / share notifications). PR #99 on `feature/notification-prompt-and-settings`.

**Architecture (all new, jsdom-free, pure where possible):**
- `src/lib/notification-types.ts` — DATA-DRIVEN registry `NOTIFICATION_TYPES` (today one entry: `{key:'shared', title:'Shared with me', description:'Content sent by friends'}`) + `defaultPrefs()`/`anyEnabled()`. Add a type = one-line append; Settings + explainer both map over it.
- `src/lib/notification-gating.ts` — PURE, unit-tested: `shouldShowExplainer()` (home: once, only while permission==='default'; shared: once, only if homeSeen && !granted && hasReceivedShares) and `decideSaveAction()` (OS prompt requested ONLY here, only on default+anyEnabled).
- `src/lib/notification-storage.ts` — once-per-client flags + prefs in `localStorage` (`notif.explainer.home.seen`, `notif.explainer.shared.seen`, `notif.prefs`). SSR/blocked-store safe. "Per client" = per browser-profile / per PWA install.
- `src/lib/push-client.ts` — the ONE client seam for subscribe/unsubscribe/permission, refactored out of PushRegistrar. App code drives push through here.

**Key behavior change:** `PushRegistrar` NO LONGER auto-prompts for permission on load. It only re-syncs an already-granted subscription. The explicit ask now lives in the explainer ("Allow") and Settings → Save. Toggling never asks the OS.

**Prefs are client-only** (localStorage), not server-persisted. The single current type maps 1:1 to the only push we send, so turning it off → `unsubscribeFromPush()` (no pushes); on + Save → subscribe. Toggle is real without a DB change. NOTE: when a SECOND type is added, one subscription serves many types → you'll need server-side per-type gating in `POST /api/shares` to keep each toggle honest.

**OS re-permission constraint (the important gotcha):** Once notification permission is `denied` at the OS/browser level, `Notification.requestPermission()` resolves IMMEDIATELY to `"denied"` and shows no prompt — true on BOTH targets (Android Chrome tab AND installed PWA/WebAPK). There is **NO web API to deep-link** into browser/OS notification settings (`chrome://…` can't be opened from page content; PWAs can't open Android app settings). So we **can't fix it for the user** — `NotificationDeniedGuidance` shows generic recovery copy instead of a silently-broken toggle. Detect via `Notification.permission === 'denied'`.

**Follow-up (PR #100, off main after #99 merged):**
- **Save is change-gated** like the name field: `dirty = prefsChanged || pendingAsk`, where `pendingAsk = anyEnabled(prefs) && permission === 'default'`. That `pendingAsk` clause is NOT optional — without it a client that dismissed both explainer surfaces (permission stays `default`, toggle already on) could never enable from Settings = a real dead-end. Don't "simplify" to pure prefs-dirty.
- **Denied guidance is derived**, not state: `permission === 'denied' && anyEnabled(prefs)` → shows on load (not only after a Save click). Gated on `anyEnabled` so a user who turned everything off isn't nagged about being blocked.
- **Status line** (`notificationStatus({permission, enabled})` → `on|off|blocked|unsupported`, pure/unit-tested in notification-gating.ts) makes invisible states legible: granted-but-muted vs OS-blocked vs never-asked all look identical behind one toggle otherwise. Status reflects **savedPrefs** (committed), not the in-progress toggle.
- **Opt-in telemetry** through the seam: `notif.explainer.{shown,allowed,denied}` (+ `surface`) + `notif.settings.saved`. Added to the `TelemetryEvent` union (telemetry is no-op in tests, so no Playwright assertion — rely on tsc + the union).

**Testing gotcha:** headless Chromium reports `Notification.permission === 'denied'` by default (see [[project-sharing.md]] notifications.spec). That's WHY the home explainer is gated to `permission==='default'` — otherwise it would pop over every `/`-visiting spec (VAPID is configured in `playwright.config.ts` webServer, so it's not suppressed by missing keys). To test explainer UI, stub `Notification.permission` + `requestPermission` via `context.addInitScript` (pattern in `tests/integration/ui/notification-prompt.spec.ts`). Subscribe/unsubscribe are fire-and-forget (`void`) at call sites so the UI never blocks on `navigator.serviceWorker.ready`.
