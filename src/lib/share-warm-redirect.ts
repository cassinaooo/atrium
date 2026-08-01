// Builds the signed-out /i/<short> WARM redirect target: the landing page
// carrying just the share short id (?i=<short>) plus attribution. The landing
// fetches the passage title from /api/share-title (short id = token) and swaps
// its CTA to "Read: {Title}". Returns null when we can't warm-land (no origin),
// so the /i page falls back to the plain login redirect.
//
// The short id is NOT a title carrier and NOT signed — it's an opaque lookup
// key the landing resolves against the same-origin API. Keeping only the id in
// the URL also keeps the copied share link compact.

const ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
  "code",
] as const;

export function buildWarmShareRedirect(input: {
  shortId: string;
  /** Public apex origin that serves the landing (e.g. https://atriumreader.com). */
  origin: string;
  /** The incoming request's query params (attribution rides along). */
  search: URLSearchParams;
}): string | null {
  const { shortId, origin, search } = input;
  if (!shortId || !origin) return null;

  const params = new URLSearchParams();
  params.set("i", shortId);
  for (const k of ATTRIBUTION_KEYS) {
    const v = search.get(k);
    if (v) params.set(k, v);
  }
  return `${origin.replace(/\/$/, "")}/?${params.toString()}`;
}
