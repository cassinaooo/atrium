---
name: project-listening-engagement
description: "Content origin column (user/sample/agent) + sample funnel events + listened-vs-page-time engagement metrics (sample.opened/listened, reading.engagement, reading-session.ts)"
metadata: 
  node_type: memory
  type: project
  originSessionId: 8162d906-5fe9-4e19-b220-1c389345186a
---

Split into PR #224 (`feature/content-origin-db`, MERGED — the schema half, so it could
be preview-tested first) and PR #223 (`feature/posthog-listening-engagement` — the
events, stacked then auto-retargeted to main). Extends [[project-posthog-analytics]].

- **`origin` is on BOTH `snippets` AND `items`** (`'user'` default): `'sample'` = seeded
  onboarding passage (snippets only), `'agent'` = MCP-connector saves — threaded as a
  SERVER-ONLY third arg through `save-content.ts` (`savePassage/saveLink(gid, input,
  origin)`), so it can never ride a request body. Historical rows are all 'user'
  (owner chose NO title-based sample backfill; the funnel is forward-looking).
- **`sample.opened`** {snippet_id} fires at reading-session start for the sample
  (once per session); funnel = app.launched → sample.opened → sample.listened.
- **Prod test account = `test@test.com` (google_id `test-user`)**: Vercel PREVIEW deploys
  run `DISABLE_AUTH=true` against the prod DB, so previews land on this account — that's
  how the owner tests analytics on preview. I seeded it the sample passage
  (`d01c00d7-…`, origin='sample') via the Supabase management API
  (`POST api.supabase.com/v1/projects/<supabase-project-ref>/database/query`, Bearer
  $SUPABASE_ACCESS_TOKEN, dollar-quote strings — plain '' quoting breaks in the JSON
  body). Narrow queries only: dumping prod users' PII gets blocked, rightly.

- **`snippets.origin` column** (`'user'` default | `'sample'`): the seeded onboarding
  passage ([[project-default-passage]]) is now marked at creation — `DEFAULT_PASSAGE`
  itself carries `origin:"sample"`; migration backfills old rows by title. SERVER-SET
  ONLY: the snippets POST route never forwards a client `origin` (regression-guarded in
  snippets.test.ts). `Snippet.origin` is REQUIRED on the interface — new mock fixtures
  must include it.
- **`sample.listened` {snippet_id}** — THE conversion-funnel step. Fired once per reader
  session at the FIRST engine `playing` of sample audio (ground truth, not tap intent —
  note `snippet.played` does NOT fire on the reading-view Listen path, which goes through
  the playback machine, so intent-level events undercount).
- **`reading.engagement` {snippet_id, sample, listened_ms, page_visible_ms, reason}** —
  DELTAS since previous flush, reset on emit ⇒ PostHog `sum()` per snippet is exact, no
  dedup. Flushes: close / hidden / 60s heartbeat while playing / pagehide; zero-delta
  skipped. listened_ms counts while hidden (background listening); page_visible_ms only
  while visible. Insight: sum(listened_ms)/60000 = listening minutes vs page minutes.
- **`src/lib/reading-session.ts`** singleton: SnippetReader (both surfaces) owns
  start/end; PlayerProvider engine callbacks feed noteListenStart(groupId)/noteListenStop
  (playing / pause+ended+error; engine.stop() lands via the element pause event).
  Unit-tested THROUGH the real seam (mock AnalyticsClient + fake timers).
- **GOTCHA — posthog-js silently drops ALL captures from "bots" at the capture() level**
  (returns undefined, no debug log, while /flags/ + config.js still flow and identify
  still updates distinct_id — utterly misleading). `_is_bot()` checks UA blocklist,
  `navigator.userAgentData.brands` (says "HeadlessChrome" even when the UA string is
  overridden!) and `navigator.webdriver`. To verify ingestion from Playwright you must
  spoof ALL THREE: real UA + defineProperty webdriver→undefined + userAgentData→undefined
  (see /tmp-style script pattern in PR #(this branch)). Real browsers unaffected.
- **Verification without .posthog-operator.env**: the public phc_ token is extractable
  from a deployed preview bundle (`vercel curl` the page → main-app chunk → grep phc_);
  bake into a local prod build via .env.local (BUILD-TIME inlined — rebuild required),
  drive a real listen with Playwright and assert the /i/v0/e/ POSTs return 200 with the
  expected event payloads (gunzip the gzip-js request bodies). HogQL read-back needs the
  phx_ agent key, which lives only in the other clone's gitignored operator env.
