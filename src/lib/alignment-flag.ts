// Feature flag for forced alignment. Estimate is the default; alignment is an
// additive upgrade gated on this flag, so the service can be deployed + backfilled
// before any client traffic depends on it (spec §7). NEXT_PUBLIC_ so it's readable
// (inlined) on both the client and the server with no server-only imports.
export function isAlignmentEnabled(): boolean {
  return process.env.NEXT_PUBLIC_ALIGNMENT_ENABLED === "true";
}
