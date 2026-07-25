---
name: feedback-pr-preview-url
description: Every PR description must LEAD with the stable preview URL to test + a Brave Shields warning
metadata: 
  node_type: memory
  type: feedback
  originSessionId: ecdacf9a-bf26-4d9e-8b78-d44ae033c9a0
---

Start every PR description with a short **"Preview"** line ABOVE the summary, carrying two things:

1. **The stable branch preview URL** — `reader-app-<sanitized-branch>.vercel.app`
   (lowercase, every non-alnum → `-`, label capped 63 chars). `preview-deploy.yml`
   ASSIGNS this explicitly via `vercel alias set` after each deploy and re-points it to the
   latest build, e.g. `feature/full-streaming-clip` →
   `reader-app-feature-full-streaming-clip.vercel.app`. Construct it from the branch name;
   no lookup needed. Do NOT paste a per-deploy `reader-<hash>.vercel.app` URL — those pin to
   a FROZEN build, and an installed PWA pins to the origin it was opened from → the tester
   tests stale code (the auto-wire / PWA-pin trap in [[project-forced-alignment]]).

   **GOTCHA (fixed 2026-06-21, commit on `feature/full-streaming-clip`):** do NOT use
   Vercel's automatic `reader-app-git-<slug>-<hash>-willianscfa-3853s-projects.vercel.app`
   git-alias — it is NOT managed here. The repo disables Vercel's own git-builds (terraform
   `vercel_project.ignore_command`) and deploys via `--prebuilt` CLI, so that auto-alias is
   never assigned; the FIRST deploy claims it, then cancels when the next push supersedes it
   (`concurrency: cancel-in-progress`), and the URL then serves Vercel's **"Deployment
   cancelled"** page (200 HTML). If a preview link shows "cancelled", that's why — use the
   deterministic alias above (or the latest Ready per-deploy URL from `vercel ls`).
   Re-pointing by hand needs `vercel alias set`, which is PERMISSION-GATED for the agent.

2. **A Brave Shields warning** — "test with **Brave Shields DOWN / plain Chrome**". Brave
   blocks `*.sentry.io`, so ALL client Sentry telemetry (`web_vital`, `align.*`, `seek.*`)
   silently vanishes while server (Vercel) logs still flow → a "client events are 0, the
   code must be broken" false alarm (the debug trap in [[project-sentence-refine-breathe]]).
   (CSP is a build-time response header → a CSP change needs a redeploy to take effect.)

**Why:** the owner/operator/reviewer validates on the preview; leading with the right URL +
the Brave caveat removes the two most common "I tested it and X looked wrong" false alarms
(stale frozen build; missing client telemetry).

**How to apply** — top of every PR description, e.g.:
> **Preview:** https://reader-app-<sanitized-branch>.vercel.app — test with **Brave Shields
> DOWN / plain Chrome** (Brave blocks `*.sentry.io`, hiding client telemetry). Read logs
> with `/sentry-logs … --env preview`.


**vercel curl bypass (2026-07-16):** `vercel curl --deployment <url>` does NOT auto-bypass deployment protection in this headless env (302 → _vercel_sso_nonce); the automation bypass secret is only in GH secrets (VERCEL_PROTECTION_BYPASS), not readable here — preview validation is the OWNER's browser, or ask for the secret.
