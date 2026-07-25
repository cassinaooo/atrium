---
name: project-google-oauth-branding
description: "How the Google sign-in \"to continue to X\" screen branding is wired (PR"
metadata: 
  node_type: memory
  type: project
  originSessionId: 86473e37-64ee-45be-862a-432a5e3d3b09
---

The Google account-chooser "**to continue to \<X\>**" string is rendered by **Google**, not the app — no code here draws it. Two independent levers control it:

- **Domain** (`atriumreader.com`): Google echoes the registrable domain of the OAuth `redirect_uri`, which NextAuth builds from `AUTH_REDIRECT_PROXY_URL` = `local.proxy_url` in `terraform/env_vars.tf` (+ `/callback/google`). It USED to be `https://reader-app-six-tau.vercel.app/api/auth` → that throwaway deploy domain leaked onto the sign-in screen. PR #220 pointed it at `https://atriumreader.com/api/auth`. The `next.config.ts` `/api/:path*` 308 bridge already services the callback on the apex → `/app/api/auth/*`.
- **Name** (`Atrium Reader App`): the OAuth consent-screen **App name** — Google Cloud Console only, no repo change, may need re-verification if the app is Published.

**GOTCHA — coupled deploy:** changing `AUTH_REDIRECT_PROXY_URL` before the Console registers the new redirect URI (`https://atriumreader.com/api/auth/callback/google`) breaks EVERY sign-in with `redirect_uri_mismatch`. Register first (keep the old vercel URI during transition), then deploy. PR #220 ships gated DO-NOT-MERGE for exactly this.

Guard: `tests/unit/oauth-redirect-branding.test.ts` fails the build if the OAuth redirect reverts to a bare `*.vercel.app` host. Full owner steps: `docs/oauth-branding.md`. The Google-hosted screen can't be captured from CI/headless (needs real client ID + Google session) — owner verifies on a real sign-in. Note the landing-migration deliberately KEPT the vercel proxy (see [[project-landing-page]]); this change supersedes that.
