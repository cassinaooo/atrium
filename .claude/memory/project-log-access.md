---
name: project-log-access
description: How to read logs/errors for debugging — PREFER SENTRY (structured); gcloud logging + run only for Cloud Run infra/deploy.
metadata:
  type: project
---

**Prefer Sentry for ALL structured log/error reading.** It is the primary source (errors, events,
breadcrumbs, structured search). Reach for gcloud logging only for things Sentry doesn't capture
(boot crashes, infra, deploy state).

## Sentry (preferred)
Configured on the VM: `~/.sentryclirc` + env (`SENTRY_DEBUG_TOKEN`, `SENTRY_ORG=monolith-ya`,
`SENTRY_PROJECT=reader-app`, `SENTRY_URL=https://us.sentry.io`); `sentry-cli` at `~/.local/bin`.
`sentry-cli` is weak at querying — use the **API** for structured filtering:
- Issues (Sentry search syntax):
  `curl -s "https://us.sentry.io/api/0/projects/monolith-ya/reader-app/issues/?query=is:unresolved+level:error&limit=20" -H "Authorization: Bearer $SENTRY_DEBUG_TOKEN" | jq '.[] | {culprit,title,count,lastSeen}'`
- Events of an issue: `.../issues/{issue_id}/events/`
- Search syntax: `is:unresolved`, `level:error`, `environment:production`, `release:<v>`, free text.

## Cloud Run (secondary — infra/deploy only)
`claude-vps` SA has read-only `logging.viewer` + `run.viewer`.
- Aligner logs: `gcloud logging read 'resource.type="cloud_run_revision" AND resource.labels.service_name="aligner"' --project=reader-app-496702 --freshness=2h --format=json --limit=50` (add `AND severity>=ERROR`, or `AND jsonPayload.message=~"..."`).
- Deploy state: `gcloud run services describe aligner --region=us-central1 ...`; `gcloud run revisions list --service=aligner --region=us-central1 ...`.

Default to Sentry first.

## Token handling
Prefer the **`/sentry-logs` skill** — it resolves `SENTRY_DEBUG_TOKEN` from Secret Manager *inside*
the script and uses it only in the request header, so the raw token never reaches your context. That
encapsulated fetch (subprocess capture, never printed) is the correct pattern.

**The rule is exposure, not the source.** Never let the raw token land in your transcript: don't run
`gcloud secrets versions access SENTRY_DEBUG_TOKEN` *inline at the prompt* (it prints the value), and
never `echo` it. For ad-hoc curls, reference `$SENTRY_DEBUG_TOKEN` (env) — a value reference, not a
fetch-and-print. A skill/script that captures it internally is fine and rotation-safe.
