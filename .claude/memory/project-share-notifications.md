---
name: project-share-notifications
description: "Incoming-share Web Push notifications (PR #94) — VAPID, push_subscriptions, /api/push/*, SW handler, the device-only-testability + headless-permission + terraform-gating gotchas."
metadata: 
  node_type: memory
  type: project
  originSessionId: f6d42b65-61ba-4347-8f32-96ce68ddb8f7
---

When someone shares a link/snippet with me I get a **Web Push** OS notification
(fires even when the app is closed). Built on `feature/share-notifications`, PR #94.

**Exact text (product contract):** `"{name} shared a {snippet|link} with you:
{title}"` (e.g. "Ana shared a link with you: The Bitter Lesson"). `{name}` =
sender **first name** (`firstName()`); built by the pure `formatShareNotification`
in `src/lib/share-notification.ts` (unit-tested for exactness). The full string is
the notification **title** (SW `showNotification(title)`), body empty.

**Flow.** `POST /api/shares` → on a `received` share calls
`sendShareNotificationToUser` (`src/lib/push.ts`, server-only, `web-push`). It
loads the recipient's endpoints (`push_subscriptions` table, migration
`20260614000000`), pushes to each, prunes dead ones on 404/410. **Best-effort:
never fails the share; no VAPID keys → no-op.** **Pending shares don't push** (no
account/subscription yet — they surface in the tab on claim-at-signin, see
[[project-sharing]]). Client: `PushRegistrar` (root layout) asks permission,
`pushManager.subscribe`, POSTs to `/api/push/subscribe`. Public key served at
**runtime** via `GET /api/push/vapid` (NOT `NEXT_PUBLIC_` build-time inlining — so
one build works with/without push, and tests only need runtime env).

**Keys:** `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`.

**GOTCHA — testability (same posture as [[reference-ci-audio-test-limits]]).** Real
OS-notification delivery is **device-only** (no FCM/autopush in CI). So:
- Vitest covers the exact text, the send/prune, and the route trigger (web-push +
  push-db mocked).
- Playwright (`notifications.spec.ts`) asserts only the **wiring**
  (subscribe → POST → DB row): it **stubs `PushManager.prototype.subscribe`**.
- **Headless Chromium reports `Notification.permission === "denied"` even after
  `context.grantPermissions(["notifications"])`** — so the spec ALSO stubs
  `Notification.permission`/`requestPermission` via `addInitScript`, else the
  registrar correctly bails before subscribing.

**GOTCHA — terraform gating.** The Terraform PR job runs `terraform plan`, which
**reads** `google_secret_manager_secret_version` data sources. New secrets that
don't exist yet make plan ERROR → red check. VAPID is gated behind
`var.enable_push` (default false, `count = … ? 1 : 0` on data sources + Vercel env
vars). To enable prod push: create the 3 SM secrets (+ grant the TF CI SA
secretAccessor), then set `TF_VAR_enable_push=true` in `.github/workflows/terraform.yml`.

**GOTCHA — per-secret IAM (verified 2026-06-14).** Secret Manager access here is
**per-secret**, not project-wide (same gotcha as Sentry, [[project-client-instrumentation]]
PR #56). Creating the VAPID secrets is NOT enough: the Terraform CI service account
(the one in the `GOOGLE_CREDENTIALS` GH secret, already bound on `SENTRY_*` /
`GOOGLE_APPLICATION_CREDENTIALS_JSON`) must ALSO get `roles/secretmanager.secretAccessor`
on each of `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` / `VAPID_SUBJECT`, or
`terraform plan` 403s ("Permission 'secretmanager.versions.get' denied … or it may
not exist") only on the VAPID reads while the older secrets read fine.
`gcloud secrets add-iam-policy-binding <SECRET> --member=serviceAccount:<TF_CI_SA>
--role=roles/secretmanager.secretAccessor`. NOTE: `claude-vps@` has NO
secretmanager perms at all, so an agent can't create/grant/verify these — it's an
operator step; the only agent-side check is watching the Terraform CI plan succeed.

**Test VAPID keys** are injected into the Playwright server via
`playwright.config.ts` `webServer.env` (runtime → covers dev + prod-mode + CI; no
build inlining). Throwaway, not secrets.

**INCIDENT + hardening (PR #102, 2026-06-15) — "notifications never delivered".**
Two real iOS users granted permission, shared both directions, got NOTHING. Root
cause: **prod `VAPID_PUBLIC_KEY` was the literal placeholder `<PUBLIC_KEY>`** (12
chars, not base64url) — someone created the SM secret with a placeholder to make
`terraform plan` pass under `enable_push=true` and never filled the real value.
It's non-null so it passed the client null-check, then `atob()` threw on the
angle brackets **inside `subscribeForPush`'s swallowed try/catch** → **zero
`push_subscriptions` rows for anyone, silently**. Evidence chain: `/api/push/vapid`
served `<PUBLIC_KEY>`; Vercel logs showed 7× `GET /api/push/vapid 200` but **zero
`POST /api/push/subscribe`**; DB had 0 subscription rows; send no-ops at
`if(!subs.length)`. NOT a send bug, NOT iOS-tab (manifest is `standalone`, users
were prompted ⇒ installed).
- **Operator fix (agent CAN'T do — no SM access):** replace the placeholder SM
  secret values with a real `npx web-push generate-vapid-keys` pair, redeploy,
  then **verify `curl …/api/push/vapid` returns an 87-char base64url key**, not
  `<PUBLIC_KEY>`. "terraform apply succeeded" ≠ "the secret VALUE is real".
- **Code hardening shipped:** `isValidVapidPublicKey` (`src/lib/push-platform.ts`,
  base64url+65-byte) enforced in `/api/push/vapid` (serves null + logs
  `push.vapid_key_invalid`) AND `push-client.ts` (bad key = captured error, never
  a downstream throw). Full push telemetry (see [[project-client-instrumentation]]):
  client lifecycle → Sentry breadcrumbs + `captureError`; server send path → Vercel
  `logger` events (`push.skip` no_vapid_keys/no_subscription, `push.send_start`,
  `push.send_done` summary, `push.pruned`, `push.send_failed`). iOS Safari-tab now
  detected (`detectPushPlatform` → `needs-install`) → Add-to-Home-Screen guidance
  instead of a dead toggle; `notificationStatus` gained an optional `platform`.

Relates to [[project-sharing]], [[feedback-shared-supabase]],
[[reference-ci-audio-test-limits]], [[project-client-instrumentation]].
