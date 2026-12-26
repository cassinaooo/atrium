---
name: project-aligner-deploy-wiring
description: "Git-lineage aligner-URL resolution + GHA-driven preview deploys (in progress, branch feat/aligner-url-lineage)"
metadata: 
  node_type: memory
  type: project
  originSessionId: ecdacf9a-bf26-4d9e-8b78-d44ae033c9a0
---

Reworking how an app preview learns WHICH aligner to call, to make these invariants hold
(owner-stated): (1) preview → PROD aligner if the branch has NO aligner change (incl. infra);
(2) preview → that branch's PREVIEW aligner if it does; (3) prod → always prod aligner.
Branch `feat/aligner-url-lineage`. Builds on [[project-streaming-align-unify]] / [[project-forced-alignment]].

**Why the old wiring is broken:** an aligner-code branch set a *branch-scoped* Vercel `ALIGNER_URL`
env var via an out-of-band CI curl. It RACED — Vercel binds env at deploy-CREATE time, so the value
written ~7min later (after the aligner image built) only took effect on the NEXT push (the "auto-wire
race") — AND it missed aligner INFRA changes (`deploy-tagged` triggers on `services/aligner/**` only,
not `terraform/app/aligner.tf`).

**The model (owner-chosen):**
- App deploy RESOLVES `ALIGNER_URL` from GIT LINEAGE and passes it per-deployment
  (`vercel deploy --prebuilt -e ALIGNER_URL=$(resolver)`) — deterministic, race-free.
- Resolver SHIPPED + unit-tested: `scripts/resolve-aligner-url.mjs` (+ tests/unit/resolve-aligner-url.test.ts,
  9 green). Pure `resolveAlignerUrl/tagUrl/alignerTag`: last commit on HEAD touching aligner paths
  (`services/aligner` ∪ `terraform/app/aligner.tf` ∪ `.github/workflows/aligner.yml`); if it's an ancestor
  of main → prod URL, else → its `sha-<short12>`-tagged Cloud Run revision URL
  (`https://sha-…---<root>`, reversible by aligner-client `tokenAudience`).

**BUILT — PR #135 (pieces 1–5):** `preview-deploy.yml` (new, push to non-main → resolve →
`vercel build` + `vercel deploy --prebuilt -e ALIGNER_URL=…`); `aligner.yml deploy-tagged` tags
`sha-<short12>` (drops the branch-env curl); `terraform vercel_project.ignore_command` (VERCEL_ENV
preview→exit0 skip, prod→build); `aligner-cleanup.yml` walks the PR commits to retire sha tags.
**Owner directive: NO silent fallback** — if the branch changed the aligner and its sha-tag revision
isn't live, the deploy BLOCKS + opens an `incident` issue (never quietly uses prod, which would mask a
broken aligner build = the exact bug class we fight).

**IMPLEMENTATION GOTCHAS (from #135's first runs):**
- **`vercel deploy --prebuilt` from a GHA WORKS** (local `vercel build` → upload output; bypasses the
  remote build + `ignore_command`). Inject the per-deploy aligner via `-e ALIGNER_URL=…`.
- **Don't CONSTRUCT the Vercel branch alias** — `reader-app-git-<slug>-<vercel-team>` blows
  the 63-char DNS host label for long branches → Vercel TRUNCATES the slug + appends a 6-hex hash
  (`feat/aligner-url-lineage` → `reader-app-git-feat-aligner-u-599dd0-…`). Manual `vercel alias set` with
  the full name fails "Invalid alias". Pass `--meta githubCommitRef=<branch>` and let Vercel assign it;
  look it up with `vercel inspect <deploy-url>` (grep `reader-app-git-…`). Alias reporting is non-fatal
  (UX nicety, not a correctness gate).
- **Trigger coordination:** `preview-deploy.yml` runs on `push` (non-main); `aligner.yml deploy-tagged`
  runs on `pull_request`. A push to a PR'd branch fires BOTH (push + pull_request-synchronize) → they
  coordinate (preview-deploy's require-step waits ≤10min for the aligner build). The FIRST push BEFORE a
  PR exists has no aligner build → fails loud (acceptable per the no-fallback directive).
- **PRE-MERGE caveat:** `ignore_command` applies only when terraform runs on MERGE, so on the wiring
  branch itself BOTH Vercel git-integration AND the GHA deploy a preview (double). Validate the clean
  single-deployer + preview-aligner path on a fresh aligner branch AFTER merge.

**CORRECTION (owner caught me): terraform MANAGES the Vercel project** — `vercel_project.reader_app`
(terraform/app/main.tf:110), so `ignore_command` (Ignored Build Step) is a terraform attribute, NOT a
dashboard-only/operator setting. Plan to disable Vercel's auto PREVIEW git-builds (so the GHA is the
sole preview deployer) WITHOUT touching prod:
`ignore_command = "if [ \"$VERCEL_ENV\" = preview ]; then exit 0; else exit 1; fi"` (exit 0 = skip
build). Preview git-builds skip; the GHA's `--prebuilt` upload bypasses the ignore step; prod
(`VERCEL_ENV=production`, `release.yml` `vercel deploy --prod`) is untouched (exit 1 = build). So the
WHOLE change is terraform + GHA — no operator step. Prod already deploys from a GHA (`release.yml`
`npx vercel deploy --prod`); previews are still Vercel git-integration auto-deploys today.

**DECISION (2026-06-21): v1 = IMAGE-only preview aligners.** A preview aligner is built only for
`services/aligner/**` (code) changes. An INFRA-only aligner change (`terraform/app/aligner.tf`, e.g. the
#132 concurrency tweak) does NOT auto-build a preview revision — owner will **tolerate a MANUAL deploy**
for those previews (rare, and infra is about to change substantially). So skip the genuinely-hard edge
(a `gcloud --tag sha-X --no-traffic` revision carrying terraform config-as-flags). The resolver still
*detects* infra changes (so the lineage points right once a manual preview exists); we just don't
automate building it.

**CONFIG-CHANGE TRAFFIC RE-PIN — FIXED (PR #136).** The #120 traffic name-pin (prod pins by revision
name so `--no-traffic` previews can't steal prod via `latest`) meant a terraform-only CONFIG change
(concurrency/env/scaling) created a prod revision at 0% traffic that nothing re-pinned (aligner.yml's
re-pin is gated on `services/aligner/**`, not terraform) — the #132 incident (manual `update-traffic`).
`terraform.yml` now re-pins after apply. **First cut (#136) was BROKEN — fixed in #138.** Two bugs
(#136): (1) terraform's `latest_created_revision` output returns a FULL resource path
(`projects/…/revisions/<name>`) → `update-traffic` rejects it (>63 chars); (2) that value was the
SERVICE's latest-created which had become a throwaway sha-* PREVIEW → tried to pin prod to a preview
(the tag-guard compared full-path vs short revisionName → missed). It crashed the Terraform workflow on
apply (apply itself succeeded; the step ran after — so prod traffic was UNTOUCHED, gcloud rejected the
bad input). Root issue: terraform's OWN revision can't be singled out from "latest created" (preview-
polluted), and "latest untagged" picks STRANDED older revisions (would've wrongly pinned aligner-00035).
**FIX (#138): a BEFORE/AFTER diff** — capture `status.latestCreatedRevisionName` before apply; after, if
it CHANGED (apply minted a new revision) AND the new one is UNTAGGED, re-pin to it by name. KEY FACT:
`status.latestCreatedRevisionName` EXCLUDES tagged `--no-traffic` previews (verified: `…-00035` not the
`…-00046` preview) — so previews never trigger it. `set +e` throughout = best-effort, NEVER fails the
workflow; warns + skips on ambiguity. GOTCHA: terraform.yml's workflow triggers on `terraform/**` ONLY,
NOT `.github/workflows/terraform.yml`, so a fix to the workflow itself is NOT exercised until the next
real terraform/** apply. So now: code changes re-pin via aligner.yml, config changes via terraform.yml.

**GOTCHA — editing `terraform/app/aligner.tf` AT ALL trips the lineage gate.** The resolver's ALIGNER_PATHS
includes `terraform/app/aligner.tf`, so ANY edit to it (even an output/comment, like #136) makes the resolver
flag the branch as an aligner change → `preview-deploy` resolves to a `sha-<C>` preview that v1 doesn't
auto-build → **the preview deploy BLOCKS** (fail-loud, no prod fallback). Expected for real infra changes
(manual preview deploy); a nuisance for tooling-only aligner.tf edits — validate those via `terraform
plan`, not a preview. (Don't relocate outputs to dodge detection — the next real config change in
aligner.tf SHOULD trip it.)

**VALIDATED (2026-06-21, throwaway PR #137 closed after):** happy path works e2e — a real
`services/aligner` change → `aligner.yml` tagged `sha-5ee18667e43c`, `preview-deploy` resolved
`ALIGNER_URL=https://sha-5ee18667e43c---aligner-…` (the PREVIEW aligner, not prod), the require-step
confirmed "is live", deployed. Fail-loud path shown by #136 (infra change → block). Vercel preview
auto-deploy is OFF (ignore_command applied on the #135 merge → the GHA is the sole preview deployer).

**KNOWN MINOR FOLLOW-UPS (not yet fixed — flagged, low priority):**
1. **Infra (aligner.tf) PRs show a red/blocked `preview-deploy` + would open an incident** (I cancel the
   run manually to avoid the incident). The block is correct (v1 = manual preview for infra), but for the
   EXPECTED infra-only case (aligner.yml never ran → no build) it could SKIP-not-fail (and skip the
   incident), reserving the incident for a real aligner-build failure. No required-checks gate today, so
   infra PRs still merge.
2. **Orphaned tagged-revision leak — FIXED (#139).** A branch changing ONLY
   `.github/workflows/aligner.yml` used to still trigger `deploy-tagged` (it's in the workflow's
   `paths`), building a preview tagged by the last services/aligner CONTENT commit — often a MAIN
   commit (e.g. #135 → `sha-c55cb41eb991`) that `aligner-cleanup` (PR-commit-scoped) couldn't retire →
   leak. Fix: a `changes` job (`git diff --quiet origin/main...HEAD -- services/aligner`) + gate
   `deploy-tagged`'s `if` on `needs.changes.outputs.aligner_src == 'true'`, so a workflow-only PR skips
   the build entirely (matches the resolver, which returns prod for it). (Pre-existing leaked revisions
   like sha-c55cb41 still need a one-off manual retire — traffic/revision deletes are operator-only.)

**BRANCH-STATE AUDIT (verified by inspection, not per-state test):** the sha contract holds by
construction — resolver and `aligner.yml deploy-tagged` run the IDENTICAL
`git log -1 --format=%H <head> -- services/aligner terraform/app/aligner.tf` → `sha-<first12>`. Builds
resolve to the CORRECT aligner in every state: app/workflow-only→prod; aligner-code→sha preview;
infra-only→fail-loud block (v1); code+infra→sha preview (config not previewed). prod is never served a
preview (release.yml uses the prod ALIGNER_URL; both re-pin paths pin UNTAGGED revisions only).
**code+infra MERGE RACE — FIXED (#139).** When ONE merge changed both services/aligner AND
terraform/app/aligner.tf, `aligner.yml` LIVE re-pin and `terraform.yml` re-pin ran concurrently
post-merge (last-writer-wins → could serve new code + OLD config). A MERGE QUEUE does NOT fix this
(serializes PRs, but the race is two workflows on ONE post-merge push). Fix: the LIVE deploy WAITS for
the terraform apply on that SHA (only when the commit's file list includes terraform/app/aligner.tf; polls
`gh run list` for the Terraform run, needs `actions:read`), THEN deploys — `gcloud run deploy` preserves
the template so the revision inherits terraform's new config AND the new image, and the LIVE re-pin
(running last) is authoritative. Best-effort (set +e, timeout→proceed). NOT the inverse ("aligner skips
re-pin, terraform wins") — that's wrong because terraform's `ignore_changes[image]` revision could carry
the OLD image if it applied before the image push. The wait/inherit/re-pin is the correct authoritative
order. Only exercised on a real code+infra merge (LIVE deploy is main-push only).

See [[project-streaming-align-unify]] for the #131/#132 cold-start work this came out of. PR
descriptions: [[feedback-pr-preview-url]].
