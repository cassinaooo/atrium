# Atrium landing (static site)

Hand-written static landing page, deployed as its **own** Vercel project
(`atrium-landing`, root directory = this folder). The app project owns the
`atriumreader.com` domain and proxies the apex + `/media/*`, `/robots.txt`,
`/analytics.js` here. Full architecture/deploy map:
[`docs/landing-page-deploy.md`](../docs/landing-page-deploy.md).

Rules that are easy to trip over when editing this folder:

- **Demo video `<source>` URLs must be ABSOLUTE on this project's own origin**
  (`https://atrium-landing-willianscfa-3853s-projects.vercel.app`), never
  relative `/media/...` paths. Relative video URLs ride the apex proxy
  rewrite, whose edge cache doesn't key on the `Range` header and stores a
  `206` partial as the whole file — one pause/resume poisons the URL for every
  visitor for a week (PR #226). Guarded by
  `tests/unit/landing-media-delivery.test.ts`.
- Every OTHER landing asset the page references must be listed in the app
  project's rewrites (`next.config.ts`) or it 404s at the apex.
- `vercel.json` `/media/*` keeps `CDN-Cache-Control: no-store` (shared caches
  must never store these; browsers still cache per `max-age`).
- The project's `ignore_command` diffs `HEAD^..HEAD -- landing/` — a push only
  builds a (preview) deployment if the **head commit** touches this folder.
- Never reference the bare `atrium-landing.vercel.app` subdomain — it's a
  squatted third-party site; only the team-scoped URL above.
