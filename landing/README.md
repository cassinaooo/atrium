# Atrium landing (static site)

Hand-written static landing page, deployable as its **own** static project
(e.g. a Vercel project with root directory = `landing/`). The main Next.js app
serves the apex via `LANDING_ORIGIN` rewrites (`/`, `/media/*`, `/robots.txt`,
`/analytics.js`, `/share-cta.js`). Full architecture/deploy map:
[`docs/landing-page-deploy.md`](../docs/landing-page-deploy.md).

Notes when deploying behind a Next.js rewrite proxy:

- **Range-request caching caveat (Vercel):** `vercel.json` sets
  `CDN-Cache-Control: no-store` on `/media/*` so shared edge caches never store
  a `206` partial response as the whole resource. If your proxy edge still
  caches partials, point the `<source>` URLs in `index.html` directly at your
  static landing origin (and add that origin to `media-src` in `vercel.json`).
- Every landing asset referenced by `index.html` must be listed in `next.config.ts`
  `rewrites()` when proxied at the apex.
- **Analytics:** `analytics.js` ships with `POSTHOG_KEY` and `PROD_HOSTNAME`
  blank so self-hosted deploys don't emit events until explicitly configured.
- **Fonts:** `media/fonts/source-serif-4-*.woff2` are licensed under the SIL
  Open Font License 1.1 (see `media/fonts/OFL.txt`).
