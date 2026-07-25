---
name: project-ci-cd-pipeline
description: "CI/CD topology — PR gating, the post-merge optimistic-deploy+verify+rollback flow, and the backward-compatible-migrations rule"
metadata: 
  node_type: memory
  type: project
  originSessionId: c2934242-b014-4226-a7ae-8eca750bc8e2
---

**Workflow topology** (`.github/workflows/`):
- `ci.yml` — `pull_request` + `workflow_call`. Jobs: `checks` (lint/typecheck/unit/api) → `ui`
  (supabase start → **prod build** → Playwright at **`workers:4`**, per-worker DB isolation —
  see [[project-playwright-parallel]]). Gates PR merges; reused by release.yml. (No standalone
  `push:[main]` trigger.)
- `migration-check.yml` — PR only. Destructive-migration guard
  (`scripts/check-destructive-migrations.sh`) → `supabase db push --dry-run`.
- `release.yml` — `push:[main]` + `workflow_dispatch`. **The post-merge flow.**
- `terraform.yml` — paths-filtered to `terraform/**` (the model for path-gating).

**Post-merge flow (release.yml):** `test` (calls ci.yml) **∥** `deploy` (parallel — does NOT
wait for tests) → `verify` (`needs:[test,deploy,changes]`, `if: always()`). On any failure
where a deploy went out: **`vercel rollback <prev>`** (prev captured from the Vercel API
before deploy), then **`gh issue create`** opens a prod-only incident issue assigned to the
repo owner (`verify` has `permissions: issues:write`, `GH_TOKEN: github.token`, best-effort
`|| true`), then the run exits 1. Rationale: post-merge tests are only useful if a failure
*does something* — there's no human watching main.

**Why an Issue, not the Actions toggle:** GitHub's failed-run notification is account-level
all-or-nothing (Settings→Notifications→Actions) — it can't scope to *prod-only* (it'd also
fire on every red PR check). Issue-assignment emails are a separate, native channel, so an
assigned incident issue is the lightest prod-only alert with no SMTP/secrets.

**The load-bearing rule — migrations must be backward-compatible (expand/contract).** The
deploy applies migrations (`supabase db push`) IN PARALLEL with tests and rolls back only the
**APP**, never the DB (Supabase migrations are forward-only; DROP/DELETE are irreversible). So
the previous app version must run fine against the live schema: **ship additive changes WITH
code; defer destructive ones (drop/rename/type-change/delete) to a LATER migration** after the
new code is proven. Enforced by the guard (fails a PR whose new migration has destructive SQL
unless it carries `-- destructive-ok: <reason>`).

**Deploy is gated** by a `changes` job: docs/tests/CI/`.claude`/`supabase/config.toml`/
`seed.sql`-only merges **skip the deploy** (those never reach prod — see [[project-start-supabase-skill]]).

**PENDING before optimistic deploy is fully live** (PRs #72 webserver-logs, #74
orchestration; #73 guard MERGED): merge #74; alerting is the prod-only incident issue
(above); validate `vercel rollback` + the Vercel-API prev-capture on the first real
failing release.
Trade-off accepted: prod serves unverified code for ~the test duration, bounded by rollback.
CI timing is execution-bound — see [[project-start-supabase-skill]] (caching is a wash;
parallelism via data-independent tests is the real lever). Related: [[feedback-test-quality]].
