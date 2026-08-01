// Builds the signed-out /i/<short> WARM redirect target: the landing page
// carrying a signed share-title token so its CTA can read "Read: {Title}".
// Returns null whenever we can't produce a trustworthy warm link (no signing
// key, no title, no origin) — the /i page then falls back to the plain login
// redirect, so behavior is identical to before wherever this is unconfigured.
import { signShareTitle } from "./share-title-token";

const ATTRIBUTION_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "ref",
  "code",
] as const;

export async function buildWarmShareRedirect(input: {
  shortId: string;
  title: string | null;
  /** Public apex origin that serves the landing (e.g. https://atriumreader.com). */
  origin: string;
  /** Loaded ECDSA private key, or null when SHARE_TITLE_SIGNING_JWK is unset. */
  key: CryptoKey | null;
  /** The incoming request's query params (attribution rides along). */
  search: URLSearchParams;
  now?: number;
}): Promise<string | null> {
  const { shortId, title, origin, key, search, now } = input;
  if (!key || !title || !origin) return null;

  const token = await signShareTitle(key, { shortId, title }, now);
  const params = new URLSearchParams();
  params.set("i", token.i);
  params.set("t", token.t);
  params.set("s", token.s);
  params.set("e", String(token.e));
  for (const k of ATTRIBUTION_KEYS) {
    const v = search.get(k);
    if (v) params.set(k, v);
  }
  return `${origin.replace(/\/$/, "")}/?${params.toString()}`;
}
