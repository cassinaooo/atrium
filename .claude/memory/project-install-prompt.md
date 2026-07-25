---
name: project-install-prompt
description: PWA install prompt (PR
metadata: 
  node_type: memory
  type: project
  originSessionId: b5e765c9-2fc4-4f29-a71e-9ac4bec0dff2
---

PWA install prompt, platform-correct + coordinated with the notification prompt.
Branch `feature/pwa-install-prompt`, PR #170.

**THE REUSABLE BIT — boot-prompt sequencer.** Before this there was NO central
boot-prompt sequencer; the notification explainer mounted itself on Home
(`NotificationExplainerGate surface="home"`) and decided alone. Any future
boot-time prompt MUST route through the new pure `src/lib/boot-prompt.ts`
`pickBootPrompt({installEligible, notifEligible})` → `'install'|'notif'|null`,
rendered by `src/components/BootPrompts.tsx` (mounted once on Home, REPLACES the
bare gate). Guarantee: **at most one boot prompt per launch** (no simultaneous /
back-to-back popups). Order is **install-first** (installing is the precondition
for iOS push). `BootPrompts` re-evaluates on `subscribeInstall` change (a
`beforeinstallprompt` can land a beat after mount) but only until a choice locks
in for the launch. The Shared-tab notification surface is untouched (still its own
`NotificationExplainerGate surface="shared"`). Add the next prompt as a third
branch here, not as a new self-mounting component.

**State model (per client / per install, localStorage `install.state`,
`src/lib/install-storage.ts` mirroring notification-storage):**
`none → eligible` · `dismissed → eligible again only after 48h` ·
`denied → NEVER auto again` · `installed → NEVER`. Pure machine in
`src/lib/install-gating.ts` (`installEligible({state,isStandalone,canInstall,now})`,
`DISMISS_COOLDOWN_MS = 48h`, reducers `recordDismissed/Denied/Installed`). The
Settings → **App** → Install button BYPASSES this gate entirely (explicit on-demand
re-entry, works even after deny) — `src/components/InstallSettings.tsx`.

**Dismiss vs deny (owner decisions):** our banner "Not now" / backdrop / Esc =
**dismiss (48h)**. Permanent **deny** = cancelling the native OS chooser
(`userChoice.outcome === 'dismissed'`) OR iOS "Don't show again" (iOS has no OS
deny signal, so the link is its only explicit-decline path).

**Per-platform method** — pure `src/lib/install-platform.ts`
`installMethod({isStandalone,hasDeferredPrompt,isIosSafari})` →
`native | ios-guide | none`. Android/desktop Chromium = `native` (replay the
captured `beforeinstallprompt` via `promptNativeInstall()`); iOS **Safari only**
(in-app browsers CriOS/FxiOS/FBAN/Instagram/GSA excluded — they can't A2HS) =
`ios-guide`; already-standalone or unsupported = `none`. iPadOS-Safari-as-Mac is
handled in the client wrapper (`navigator.maxTouchPoints`), not the UA-pure fn.

**Client seam** `src/lib/install-client.ts`: captures `beforeinstallprompt`
(preventDefault + stash the single-use event) + `appinstalled` (→ `recordInstalled`),
exposes `detectInstallMethod/isStandalone/hasDeferredPrompt/subscribeInstall/
promptNativeInstall`. Wired in `instrumentation-client.ts` (pre-hydration, so the
early-firing event is never missed). Standalone detection = `display-mode:
standalone` ∨ legacy `navigator.standalone` (reused from lifecycle.ts/push-client).
`app.installed` product event still emitted by lifecycle.ts (unchanged).

**GOTCHA — Playwright stub for `beforeinstallprompt`** (no real event fires
headless; chooser is device-only, like push/audio). Fire a fake event
**synchronously** the moment the app attaches its listener, by wrapping
`window.addEventListener` in an `addInitScript`: `realAdd(...)` then if
`type==='beforeinstallprompt'` `dispatchEvent(makeEvent())`. Synchronous (NOT
setTimeout) → deferred event captured before `BootPrompts` evaluates =
deterministic, no race. The fake event's `prompt()` increments a counter,
`userChoice` resolves to a chosen outcome. Headless Chromium reports
`Notification.permission==='denied'`, so the notif explainer is naturally
suppressed in install-focused specs — clean isolation; the collision test stubs
permission `'default'` to make BOTH eligible and prove install wins.
`tests/integration/ui/install-prompt.spec.ts` + 4 unit specs. Run e2e on the PROD
build (`PROD=1`; snippet/`next dev` pg.ts toISOString 500s, the usual gotcha).
Telemetry `install.*` is no-op in the test build (no assertions).

Relates to [[project-notification-settings]], [[project-share-notifications]],
[[project_pwa_state]]. App copy uses "Reader" (matches NotificationInstallGuidance;
manifest name is "Atrium" — owner can re-skin).
