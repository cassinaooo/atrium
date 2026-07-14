# Google sign-in screen branding

When a user signs in, Google's account-chooser / consent screen shows:

> **Choose an account**
> to continue to **_X_**

Historically **_X_** was `reader-app-six-tau.vercel.app` — a throwaway Vercel
deploy domain leaking into the sign-in UI. This doc explains what controls that
string and how it's now branded to **Atrium**.

## What controls the string

The text is rendered by **Google**, not by this app — no code here can draw it.
Google fills the slot from **two independent levers**:

| Lever | Result on the Google screen | Where it lives |
|---|---|---|
| **A. OAuth consent-screen "App name"** | shows the **name** — `Atrium Reader App` | Google Cloud Console → APIs & Services → OAuth consent screen |
| **B. OAuth `redirect_uri` host** | shows the **domain** — `atriumreader.com` | this repo: `terraform/env_vars.tf` `local.proxy_url` |

For an app without verified branding, Google echoes the **registrable domain of
the `redirect_uri`** it was handed. NextAuth builds that redirect_uri from
`AUTH_REDIRECT_PROXY_URL` (= `local.proxy_url` + `/callback/google`). Pointing it
at the owned domain (Lever B) is a code change; the App name (Lever A) is a
console-only change. Do both for name **and** domain to read as Atrium.

## Lever B — done in this repo

`terraform/env_vars.tf` now sets:

```hcl
proxy_url = "https://atriumreader.com/api/auth"
```

The `next.config.ts` `/api/:path*` 308 bridge routes the callback on the apex
(`https://atriumreader.com/api/auth/callback/google`) into the real handler at
`/app/api/auth/*`, so the apex host is fully serviceable as the OAuth callback.

Guarded by `tests/unit/oauth-redirect-branding.test.ts`, which fails the build if
the OAuth redirect ever reverts to a bare `*.vercel.app` host.

## ⚠ Owner steps (Google Cloud Console — required)

These need Console access to the OAuth client (project `reader-app-496702`) and
**cannot be done from code**.

### 1. Register the new redirect URI — DO THIS BEFORE THE ENV CHANGE DEPLOYS

The `AUTH_REDIRECT_PROXY_URL` change is **coupled** to the Console: if terraform
applies the new value before Google accepts the new redirect URI, **every
sign-in breaks** with `redirect_uri_mismatch`.

APIs & Services → Credentials → the OAuth 2.0 Client ID → **Authorized redirect
URIs** → Add:

```
https://atriumreader.com/api/auth/callback/google
```

Keep the existing `https://reader-app-six-tau.vercel.app/api/auth/callback/google`
entry registered during the transition (harmless once the env var no longer
points at it; remove later if desired).

### 2. Set the App name (for the name to show)

OAuth consent screen → **App name** → `Atrium Reader App`. While there, set the
app **logo**, the **application home page** (`https://atriumreader.com`), and the
**authorized domain** (`atriumreader.com`).

Notes:
- If the app is **Published** (not Testing) and the App name / logo / domains
  change, Google may require **re-verification**; the raw domain can keep showing
  until verification completes.
- Set an **authorized domain** of `atriumreader.com` so Google accepts the apex
  redirect URI and home-page/branding fields.

## Verifying

The Google-hosted screen can only be confirmed on a **real sign-in** (or the
preview) — it can't be reached from CI/headless (needs the real client ID + a
Google session). After steps 1–2 and a deploy, start a sign-in from
`https://atriumreader.com/app/login` and confirm the screen reads
**"to continue to Atrium Reader App"** (name) / **`atriumreader.com`** (domain),
not the Vercel deploy domain.
