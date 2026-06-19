---
name: sentry-logs
description: Read Sentry structured logs (the `ourlogs` dataset) for ANY environment (preview/production) from the CLI — query app (TS) or aligner (Python) events with their custom attribute VALUES, filter by --env. This is the DEFAULT way to read "logs" for this app. Use when asked to "check the logs", "check Sentry", "what does Sentry show", "check preview/prod logs", read align.done/seek.tap/etc., or debug via structured logs. Needed because the Sentry MCP can't render/filter custom log attributes and there is no Sentry CLI for logs.
---

# Reading Sentry structured logs

`scripts/sentry_logs.py` queries Sentry's EAP **`ourlogs`** dataset via the Events
API, pulling the read token from Secret Manager. Stdlib only (no deps). Use it
instead of the Sentry MCP — the MCP can match `message:` but **cannot render or
filter custom attributes** (`has:seg` → 0, `tags[…]` → null), which makes it useless
for the values you actually want.

## Usage

```bash
python3 .claude/skills/sentry-logs/scripts/sentry_logs.py '<sentry query>' [-f fields] [--prefix P] [--env E] [-p period] [-n limit]
```

- **query** — Sentry search syntax, e.g. `message:"align.done"`, `message:"align.failed"`.
- **-f/--fields** — comma list of attribute names; suffix `:string` for string attrs
  (default `number`). e.g. `rtf,audio_sec,mean_score,preview:string`.
- **--prefix** — attribute namespace. **Default `message.parameter.`** = the Python
  **aligner** (sentry-sdk stores `logger.info` kwargs as message-template params).
  Pass **`--prefix ''`** for the **TS app**, which uses BARE keys.
- **-e/--env** — `preview` / `production` / `development`. App (TS) events are tagged
  by Vercel env; the aligner's live revision is `production` and its tagged preview
  revisions are `preview`. **Be specific — say which env you're checking.**
- **-p** period (`1h`/`24h`/`7d`, default `1h`), **-n** limit (default 10).

## Examples

```bash
# Aligner: per-paragraph alignment quality (rtf/score/length + the PII sentence preview)
sentry_logs.py 'message:"align.done"' -f rtf,audio_sec,mean_score,n_sentences,preview:string
# Aligner: any hard failures
sentry_logs.py 'message:"align.failed"' -f seg,audio_key:string -p 24h
# App / TS event on PREVIEW — bare keys + env filter
sentry_logs.py 'message:"seek.tap"' --env preview --prefix '' -f seg,sentence,text:string -p 24h
# What lit up vs what was clicked (highlight uses `sentence`, not `index`)
sentry_logs.py 'message:"seek.highlight"' --env preview --prefix '' -f seg,sentence,source:string,text:string
```

## Facts baked in
- Org `monolith-ya`, region `https://us.sentry.io`, GCP project `reader-app-496702`.
- Token: `SENTRY_DEBUG_TOKEN` from Secret Manager (narrow read scopes; `claude-vps`
  can access it). Never printed. (The broader `SENTRY_CI_AUTH_TOKEN` is NOT used here.)
- Dataset `ourlogs`; custom attributes are typed `tags[<key>,number|string]` — the
  script builds these for you from `-f`.

## Auth prerequisite
`gcloud` must be authed in project `reader-app-496702` with Secret Manager access to
`SENTRY_DEBUG_TOKEN` (granted to `claude-vps`). No Sentry CLI / DSN needed.
