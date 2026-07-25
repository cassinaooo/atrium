---
name: reference-sentry-logs
description: "How to read prod Sentry structured logs — use the /sentry-logs skill (CLI), NOT the Sentry MCP (which can't render custom attributes)"
metadata: 
  node_type: memory
  type: reference
  originSessionId: 603ec745-e012-49d3-a986-f84bbd034255
---

**Sentry is THE source for "logs" in this app** (any env). To read **structured
logs** (the `ourlogs` dataset), use the **`/sentry-logs` skill**
(`.claude/skills/sentry-logs/scripts/sentry_logs.py`) — a stdlib-only CLI that hits
the Events API with the read token from Secret Manager. Default to it whenever asked
to "check the logs" / "check Sentry" / "check preview|prod logs".

```
# specify the env! preview while iterating, production for prod
python3 .claude/skills/sentry-logs/scripts/sentry_logs.py 'message:"align.done"' \
  --env preview -f rtf,audio_sec,mean_score,n_sentences,preview:string
# TS/app events use BARE keys → add  --prefix ''   e.g. seek.tap -f seg,sentence,text:string
# NB: seek.highlight's index is logged as `sentence` (not `index`); `source` is a string.
```

Hard-won facts:
- **The Sentry MCP is useless for custom log attributes** — it matches `message:` but
  can't render or filter attributes (`has:seg`→0, `tags[…,number]`→null), for BOTH TS
  and Python sources. (The user dropped the Sentry MCP for this reason.) There is no
  Sentry CLI for querying logs. So the direct Events API (this skill) is the only way.
- Org `monolith-ya`, region `https://us.sentry.io`, GCP `reader-app-496702`.
- Token **`SENTRY_DEBUG_TOKEN`** in Secret Manager — `claude-vps` has access; narrow
  read scopes. (The broader `SENTRY_CI_AUTH_TOKEN` was retired from this use.) Read
  with `gcloud secrets versions access`; never print it.
- `--env` filters by environment. App (TS) events tagged by Vercel env; the aligner's
  LIVE revision = `production`, its TAGGED preview revisions = `preview` (fixed in
  aligner.yml — both deploy jobs set SENTRY_ENVIRONMENT explicitly; earlier the tag
  inherited prod, a miss).
- Custom attributes are typed: `tags[<key>,number|string]`. The **Python aligner**
  namespaces `logger.info` kwargs under **`message.parameter.*`** (sentry-sdk
  template-param convention); the **TS app** uses **bare** keys. The skill's
  `--prefix` defaults to the aligner; pass `--prefix ''` for app events.
- Dropping a single bad attribute matters: Sentry log attributes must be PRIMITIVES;
  see [[project-forced-alignment]] (telemetry._sentry_attrs).
- **The reader surfaces only `string`/`number` attrs — NOT booleans.** A `boolean` event
  field (e.g. `cached`, `deferred`) renders as `null` even though it's transmitted fine.
  So a telemetry field you'll want to FILTER/GROUP by must be emitted as a STRING
  (`cache: "hit"|"cold"`, `outcome: "final"|"derived"|"exhausted"`), not a bool. Bit the
  `align.lag` benchmark (#150) — `cached`/`exhausted` came back null until stringified.
- **No per-deployment discriminator by default** — Sentry `release` is NOT set in this app,
  so with multiple PREVIEWS live at once their events all share `env:preview` and intermix.
  To isolate one deployment, stamp events with `RUNNING_BUILD_ID` (= `NEXT_PUBLIC_BUILD_ID` =
  the Vercel deployment id) and filter/display `build:string` (done for `align.lag`, #150). An
  event that exists only on YOUR branch (e.g. a brand-new event name) is already self-isolating.
