// Feature flag for forced alignment. Estimate is the default; alignment is an
// additive upgrade gated on this flag, so the service can be deployed + backfilled
// before any client traffic depends on it (spec §7). NEXT_PUBLIC_ so it's readable
// (inlined) on both the client and the server with no server-only imports.
export function isAlignmentEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_ALIGNMENT_ENABLED === "true") return true;
  // Test-only CLIENT override (mirrors the DISABLE_AUTH / `test-worker` cookie pattern
  // already shipped in src/auth.ts): lets a single prod-mode Playwright build exercise
  // the alignment-on path (breathing + audio gate) without a separate build, while CI's
  // estimate-mode specs (no cookie) keep alignment OFF. Inert in real use — prod sets
  // the env true, and the feature degrades to the estimate anyway.
  if (typeof document !== "undefined" && /(?:^|;\s*)test-alignment=1(?:;|$)/.test(document.cookie)) {
    return true;
  }
  return false;
}
