// Copy link — the clipboard payload behind the ShareSheet's "Copy link"
// action. The copied URL is the canonical APEX short link (atrm.app/i/<short>;
// the apex redirect forwards it into /app with the query preserved) carrying
// the sharer's referral code, so signups the link drives attribute to the
// sharer through the existing pipeline (proxy `atrium_attr` cookie →
// applySignupAttribution). utm_source=share distinguishes user copy-links from
// operator marketing links (utm_source=ref).
//
// Pure module: no Next/server imports, safe for unit tests and any runtime.
import { customAlphabet } from "nanoid";

export const COPY_LINK_ORIGIN = (
  process.env.NEXT_PUBLIC_SHORT_LINK_ORIGIN ||
  process.env.NEXT_PUBLIC_APP_ORIGIN ||
  "https://example.com"
).replace(/\/+$/, "");

export const REFERRAL_CODE_LENGTH = 8;

// referral_codes.code has CHECK (code = lower(code)) — mint lowercase only.
const mintRef = customAlphabet("0123456789abcdefghijklmnopqrstuvwxyz", REFERRAL_CODE_LENGTH);

export function mintReferralCode(): string {
  return mintRef();
}

/** The exact string that lands on the clipboard. Ref is best-effort: a link
 *  without it still opens/claims fine, it just doesn't attribute. */
export function buildCopyLinkUrl(shortId: string, refCode: string | null): string {
  const params = new URLSearchParams({ utm_source: "share", utm_medium: "copy_link" });
  if (refCode) params.set("ref", refCode);
  return `${COPY_LINK_ORIGIN}/i/${shortId}?${params.toString()}`;
}
