// Simple sliding-window rate limiter (in-process).
// Works correctly for single-instance deployments.
// For serverless/multi-instance production use, replace the store
// with a shared Redis/Upstash backend.

const store = new Map<string, number[]>();

export function rateLimit(
  key: string,
  limit: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const timestamps = (store.get(key) ?? []).filter((t) => now - t < windowMs);
  if (timestamps.length >= limit) return false;
  timestamps.push(now);
  store.set(key, timestamps);
  return true;
}
