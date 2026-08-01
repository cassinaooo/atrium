---
name: signed-out-shell
description: The root layout wraps the signed-out shell (login/privacy/terms) — session-only client effects must be gated on a `signedIn` prop or they 401 and manufacture Sentry errors
metadata:
  type: project
---

`src/app/layout.tsx` is the ONE root layout: it wraps the **signed-out shell**
(`/app/login`, `/privacy`, `/terms`) exactly as it wraps the authed app. So any
client effect it mounts that calls a **session-only API runs for logged-out
visitors too**, where it can only 401.

That is not merely wasteful — `apiFetch` (`src/lib/api-fetch.ts`)
**reports every non-2xx to Sentry as a captured error**. So a signed-out mount
manufactures a high-priority production Issue on every login-page view.

**This actually happened** (fixed 2026-08-01, PR #289, branch
`fix/signed-out-shell-401s`). It was the app's TOP error source:

| Sentry | Error | Events | Caller |
|---|---|---|---|
| `READER-APP-18` | `HTTP 401 GET /app/api/profile` | 150 | `VoiceProvider` |
| `READER-APP-1C` | `HTTP 401 GET /app/api/profile` | 46 | `VoiceProvider` |
| `READER-APP-B` | `HTTP 401 POST /app/api/push/subscribe` | 17 | `PushRegistrar` |
| `READER-APP-C` | `push subscribe POST failed (401)` | 18 | `PushRegistrar` |

`-18` and `-1C` are the SAME error in two groups — Sentry splits on stack, and one
build's frames were un-source-mapped (`chunks/2629-….js :: i` vs
`api-fetch.ts :: apiFetch`). **Always sweep the unresolved list for duplicate
titles before declaring an error class fixed**; the ask named only three.

**Why:** The layout already calls `auth()`, so the fix was to pass
`signedIn={Boolean(session?.user?.id)}` into `VoiceProvider` and `PushRegistrar`
and early-return from their effects — the same prop-drilling `PostHogIdentifier`
already uses for `userId`. Two non-obvious details worth keeping:

- **`-B` and `-C` are ONE failure counted twice**: `subscribeForPush` adds its own
  `captureError` on top of the one `apiFetch` already emitted. Expect paired
  issues from any `apiFetch` caller that also captures on `!res.ok`.
- **Notification permission survives sign-out.** `PushRegistrar` only re-syncs when
  `permissionState() === "granted"`, and a returning-but-signed-out user still
  reports `granted` — which is why it fired on the login page at all, and why its
  counts are far lower than the profile fetch's (needs a prior grant).

**How to apply:** before adding a mount-time `apiFetch` to the root layout (or to
any provider it holds), ask whether the endpoint needs a session. If it does, take
`signedIn` and early-return. Do NOT instead silence 401s inside `apiFetch` — a 401
on an *authed* screen means the session died mid-use, which is real signal; there
were zero of those. Stop asking the question rather than stop listening.

**Testing constraint:** Playwright CANNOT cover this. The UI suite always runs with
`DISABLE_AUTH=true`, which stubs a session in, so the signed-out shell never renders
there (and `/app/login` just redirects). The guard is therefore a component test —
`tests/unit/signed-out-shell.test.tsx`, jsdom via the per-file
`// @vitest-environment jsdom` docblock, `react-dom/client` + `act` from `react`
(no RTL in this repo). Assert BOTH directions so it can't pass by breaking the
feature.

See [[project-client-instrumentation]] for the telemetry seam, [[project-sentry-triage]]
for how to pull these issues, and [[feedback-local-node26-jsdom]] for the local
jsdom trap.
