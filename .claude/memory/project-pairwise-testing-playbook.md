---
name: project-pairwise-testing-playbook
description: "Playbook for a pairwise/manual test campaign of open PRs: integration branch, account pair, backup/restore, Stripe sandbox, verification patterns — from the 2026-07-20 campaign"
metadata: 
  node_type: memory
  type: project
  originSessionId: ebf7a231-cd62-4d6f-995f-70af7ecaa36f
---

Reusable setup for a manual pairwise-testing campaign (owner runs tests by hand on
a phone; I orchestrate). Proven on PR #248 (integration of #240-#243/#247): 21/21
feature pairs, 7 bugs found+fixed, 2 features, all on ONE canonical branch.

**Integration vehicle:** branch `test/integration-pairwise` off main; merge the STACK
TIP (feat/inbox-unification carried #240/#241/#242's content) + independent branches
(#243 promo, #247 skill) — usually zero-conflict. Owner ruled it CANONICAL (fixes land
ON the integration branch, it merges to main, supersedes the sources) rather than
back-porting each fix. The final `gh pr merge` to main is ENV-GATED (main-mutating →
human must click); I can't run it.

**Account pair:** `test-account@example.com` = throwaway (delete/reset freely for
fresh-signup flows); `owner@example.com` = owner's REAL account (the two-user
sharing partner). Reading willians's PII row via `supabase db query --linked` is
auto-BLOCKED by the classifier — expected; work around it with `insert ... select id
from users where email=$1` (no PII output, matches the promo-admin recipe).

**Backup before touching willians:** in-DB shadow schema (PII-safe, restorable, nothing
enters my context): `create schema pairwise_backup; create table pairwise_backup.will_*
as select * from {users,snippets,items,shares} where user_id = willians`. Verify
counts match live + `count(*) where updated_at > backup_time = 0` to prove untouched.
Willians only ever acts as share SENDER (additive shares rows) — his snippets/items are
never mutated, so this is pure insurance. Drop the schema at campaign end.

**Preview = PROD DB.** All DB checks/setup hit prod via `supabase db query --linked`
(Management API, postgres owner; `supabase link --project-ref <supabase-project-ref>`
first — no DB password needed). Reset clovis mirroring deleteAccount: delete pending
shares to the email, then delete the user (cascades). tts_voice is NOT NULL → reset with
`= default` (Orion), not null.

**Stripe:** `STRIPE_AGENT_SANDBOX_TOKEN` (rk_test_) in env = the SAME sandbox the preview
uses (its webhook endpoint points at the prod relay) → I drive subscription transitions
via CLI (`stripe subscriptions update --trial-end=now`, `... cancel --confirm`, failing
card 4000...0341) and the relay flows them to the prod DB. NEVER touch the live
`rk_liv_` token. See [[project-subscription-gating]].

**Verification:** DB rows via `supabase db query --linked`; events via PostHog
(preview project <posthog-project-id> — see [[project-posthog-analytics]]) + Sentry logs. Log every
result live in the PR thread; keep a running pass matrix. File each bug as a PR comment
with the fix commit, don't silently fix.

**Per-test setup pattern:** owner says "ready T#" → I do DB/promo/share setup + hand the
exact preview URL with real params (`/app/i/<short>?utm_source=…&ref=…&code=…`, use the
`/app` prefix — the preview host has no apex rewrite) → owner executes → I verify backend
+ record. Owner must be LOGGED OUT (fresh tab) for signup tests; the account chooser
(`prompt=select_account`) lets them pick clovis.
