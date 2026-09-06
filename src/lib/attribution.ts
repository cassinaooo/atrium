// Marketing-attribution capture: pure helpers shared by the proxy (edge of the
// app) and the signup persistence path. The canonical inbound link is
//   https://atrm.app/i/<short>?utm_source=ref&ref=<refcode>&code=<promocode>
// Query params don't survive the OAuth round-trip, so the proxy stashes them in
// a cookie (LAST touch wins — the most recent promo/ref link is the one the
// user acted on) and provisionUser persists them once, at first sign-in.
//
// Pure module: no Next/server imports, safe for unit tests and any runtime.

export const ATTRIBUTION_COOKIE = "atrium_attr";
export const ATTRIBUTION_MAX_AGE_S = 30 * 24 * 60 * 60; // 30 days

const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;
const PARAM_KEYS = [...UTM_KEYS, "ref", "code"] as const;
const META_KEYS = ["landing_path", "captured_at"] as const;
const ALL_KEYS = [...PARAM_KEYS, ...META_KEYS] as const;

// Bound every stored value so a crafted link can't bloat the cookie / DB row.
const MAX_VALUE_LEN = 200;

// Why a signup promo code didn't apply — used for the server `attribution.
// promo_rejected` event AND the user-facing "code not applied" notice. Pure so
// both the signup path and the notice endpoint classify identically.
export type PromoRejectReason = "not_found" | "disabled" | "expired" | "capped";

export interface PromoLiveness {
  found: boolean;
  codeDisabled: boolean;
  promoDisabled: boolean;
  expiresAt: string | null; // ISO
  maxRedemptions: number | null;
  redeemedCount: number;
}

/** Classify why a promo code is NOT live, in the same precedence the signup
 *  apply gate uses (missing → disabled → expired → capped). Returns null when
 *  the code is actually live (so a caller can treat null as "no rejection"). */
export function classifyPromoRejection(l: PromoLiveness | null, now: number): PromoRejectReason | null {
  if (!l || !l.found) return "not_found";
  if (l.codeDisabled || l.promoDisabled) return "disabled";
  if (l.expiresAt && Date.parse(l.expiresAt) <= now) return "expired";
  if (l.maxRedemptions !== null && l.redeemedCount >= l.maxRedemptions) return "capped";
  return null;
}

export interface Attribution {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_term?: string;
  utm_content?: string;
  /** Referral code — resolves to users.referred_by_id via referral_codes. */
  ref?: string;
  /** Promo code — resolves to users.signup_promo_id via promo_codes → promos. */
  code?: string;
  /** Path (no query) of the param-bearing request that captured this. */
  landing_path?: string;
  captured_at?: string;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, MAX_VALUE_LEN);
}

/**
 * Pull attribution out of a request's query params. Returns null unless at
 * least one of utm_* / ref / code is present — a plain visit is not a touch.
 */
export function extractAttribution(
  params: URLSearchParams,
  path: string,
  now: number
): Attribution | null {
  const out: Attribution = {};
  for (const key of PARAM_KEYS) {
    const v = clean(params.get(key));
    if (v) out[key] = v;
  }
  if (Object.keys(out).length === 0) return null;
  const landing = clean(path);
  if (landing) out.landing_path = landing;
  out.captured_at = new Date(now).toISOString();
  return out;
}

export function serializeAttribution(a: Attribution): string {
  return JSON.stringify(a);
}

/** Safe inverse of serializeAttribution: garbage in → null out, never throws. */
export function parseAttribution(raw: string | null | undefined): Attribution | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const out: Attribution = {};
  for (const key of ALL_KEYS) {
    const v = (parsed as Record<string, unknown>)[key];
    if (typeof v === "string") {
      const c = clean(v);
      if (c) out[key] = c;
    } else if (v !== undefined) {
      return null; // wrong shape — treat the whole cookie as garbage
    }
  }
  // Metadata alone (no utm/ref/code) is not attribution.
  if (!PARAM_KEYS.some((k) => out[k])) return null;
  return out;
}

// Pages an anonymous visitor may reach; everything else under /app redirects to
// login (preserving the full target as callbackUrl, so deep links + their
// params survive the sign-in).
const PUBLIC_PATHS = new Set(["/login", "/privacy", "/terms"]);
// Public PREFIXES: the book reader (/books/…) is shareable with the open web,
// like the legal pages but a whole subtree.
const PUBLIC_PREFIXES = ["/books"];

function isPublicPath(path: string): boolean {
  return (
    PUBLIC_PATHS.has(path) ||
    PUBLIC_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))
  );
}

export interface ProxyDecision {
  /** Attribution to (over)write into the cookie, or null to leave it alone. */
  capture: Attribution | null;
  /** Base-path-relative login redirect target, or null to pass through. */
  loginRedirect: string | null;
}

export function decideProxyAction(input: {
  /** Base-path-STRIPPED pathname ("/i/xpto", "/" ...). */
  path: string;
  search: URLSearchParams;
  hasSession: boolean;
  disableAuth: boolean;
  /** False for apex requests (landing rewrite) — those must pass through. */
  inApp: boolean;
  now: number;
}): ProxyDecision {
  const capture = extractAttribution(input.search, input.path, input.now);

  let loginRedirect: string | null = null;
  if (
    input.inApp &&
    !input.hasSession &&
    !input.disableAuth &&
    !isPublicPath(input.path)
  ) {
    const qs = input.search.toString();
    const target = input.path + (qs ? `?${qs}` : "");
    loginRedirect = `/login?callbackUrl=${encodeURIComponent(target)}`;
  }

  return { capture, loginRedirect };
}
