#!/usr/bin/env node
// Resolve which aligner a build should point at, from GIT LINEAGE — the deterministic
// replacement for the branch-scoped `ALIGNER_URL` env var (which raced: Vercel snapshots
// env at deploy-create time, so a value written after the build didn't take effect).
//
// Invariants (the app build computes this, then `vercel deploy -e ALIGNER_URL=<this>`):
//   1. No aligner change on this lineage vs main → the PROD aligner.
//   2. This lineage introduced an aligner change → that change's own sha-tagged preview
//      revision (a Cloud Run `--tag sha-<short> --no-traffic` revision).
//   3. main → prod aligner (its last aligner commit is on main → rule 1).
//
// "aligner change" = a commit touching services/aligner (the IMAGE). The pure functions are
// unit-tested (resolve-aligner-url.test.ts); the git gathering is the thin CLI wrapper below.
import { execSync } from "node:child_process";

// What gets a PREVIEW aligner revision built (aligner.yml deploy-tagged): the IMAGE only
// (services/aligner). terraform/aligner.tf is DELIBERATELY excluded — a terraform change
// produces NO preview revision (it applies on merge to main, not as a `--no-traffic` sha tag),
// so treating it as "aligner changed" would demand a tag that's never built and HARD-BLOCK the
// preview (the v1 decision: image-only preview aligners; an infra-only change uses the PROD
// aligner, correct since its image == prod's). MUST match aligner.yml's `changes` gate, which
// builds a tagged revision only for services/aligner.
export const ALIGNER_PATHS = ["services/aligner"];

// Cloud Run revision tag for a commit: lowercase, ≤63 chars, [a-z0-9-]. 12 hex of the sha
// is unique enough and well within the limit. MUST match the tag aligner.yml deploys.
export function alignerTag(sha) {
  return `sha-${String(sha).slice(0, 12)}`;
}

// Cloud Run tag URL = "<tag>---" inserted after the scheme of the service ROOT url
// (e.g. https://aligner-ab12-uc.a.run.app → https://sha-…---aligner-ab12-uc.a.run.app).
// Exactly reversible by aligner-client's tokenAudience(), which strips the "<tag>---"
// prefix back to the root for the ID-token audience.
export function tagUrl(baseUrl, tag) {
  return baseUrl.replace(/\/$/, "").replace(/^(https?:\/\/)/, `$1${tag}---`);
}

// Pure decision. `alignerSha` = the last commit (reachable from HEAD) touching an aligner
// path; `alignerOnMain` = whether that commit is already an ancestor of main. Unchanged
// vs main (or none found) → prod; a branch-introduced change → its sha-tagged preview.
export function resolveAlignerUrl({ prodUrl, alignerSha, alignerOnMain }) {
  if (!prodUrl) return "";
  const base = prodUrl.replace(/\/$/, "");
  if (!alignerSha || alignerOnMain) return base;
  return tagUrl(base, alignerTag(alignerSha));
}

// --- git facts (CLI only; not run on import so tests stay hermetic) ----------------
function gitFacts(mainRef) {
  const sha = execSync(`git log -1 --format=%H HEAD -- ${ALIGNER_PATHS.join(" ")}`, {
    encoding: "utf8",
  }).trim();
  let onMain = true;
  if (sha) {
    try {
      execSync(`git merge-base --is-ancestor ${sha} ${mainRef}`, { stdio: "ignore" });
      onMain = true;
    } catch {
      onMain = false; // the aligner-touching commit is branch-only → use its preview
    }
  }
  return { alignerSha: sha, alignerOnMain: onMain };
}

function main() {
  const prodUrl = process.env.ALIGNER_PROD_URL || "";
  const mainRef = process.env.MAIN_REF || "origin/main";
  const { alignerSha, alignerOnMain } = gitFacts(mainRef);
  const url = resolveAlignerUrl({ prodUrl, alignerSha, alignerOnMain });
  // Print the resolved URL to stdout (the caller captures it); diagnostics to stderr.
  process.stderr.write(`aligner_sha=${alignerSha || "(none)"} on_main=${alignerOnMain} → ${url}\n`);
  process.stdout.write(url + "\n");
}

if (process.argv[1] && process.argv[1].endsWith("resolve-aligner-url.mjs")) main();
