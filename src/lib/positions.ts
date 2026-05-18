// Fractional indexing: generate a position between two values.
// Pass null for start/end to indicate the boundary.
export function between(lo: number | null, hi: number | null): number {
  if (lo === null && hi === null) return 0;
  if (lo === null) return hi! - 1;
  if (hi === null) return lo + 1;
  return (lo + hi) / 2;
}
