// Signed share-title token — lets the STATIC landing page trust a passage
// title it renders in the "Read: {Title}" CTA. A signed-out person opening a
// share deep link (/i/<short>) is bounced to the landing; the app mints this
// token there so the landing can display the title WITHOUT a DB lookup (it's
// static) and WITHOUT trusting an attacker-crafted ?t=… on our own domain.
//
// Asymmetric by necessity: the landing is a public bundle, so it can only hold
// a PUBLIC key. ECDSA P-256 / SHA-256 — the private key stays server-side
// (SHARE_TITLE_SIGNING_JWK); the landing embeds the matching public key and
// verifies via Web Crypto. Titles are NOT sensitive (owner ruling: anyone
// holding an app-generated link may see the title) — the signature is an
// INTEGRITY boundary (our-app-minted), not a confidentiality one.
//
// Pure Web Crypto (globalThis.crypto.subtle): runs unchanged in the Node
// server runtime and would in an edge runtime too; no Node-only imports so the
// module stays widely reachable. The canonical message format (shareTitleMessage)
// is the ONE contract the landing JS (landing/share-cta.js) must reconstruct
// byte-for-byte — a cross-check test pins them together.

/** Longest title we sign/show. Bounds the redirect URL and the button; the CSS
 *  ellipsis handles the visual fit, this just caps the raw string. */
export const MAX_TITLE_LEN = 120;

/** Token lifetime. The landing is reached in the same redirect hop, so a short
 *  window is plenty and bounds replay of a leaked signed link. */
export const SHARE_TITLE_TTL_MS = 15 * 60 * 1000;

/** Domain-separation prefix — keeps this signature from ever colliding with any
 *  other thing the key might sign. Bump the version to rotate the format. */
const MESSAGE_PREFIX = "atrium.share-title.v1";

export type ShareTitleClaims = {
  /** short_id of the shared row (the /i/<short> deep link). */
  shortId: string;
  /** Passage title, capped to MAX_TITLE_LEN by signShareTitle. */
  title: string;
};

/** The wire token: compact single-letter keys ride the landing URL as query
 *  params (i, t, s, e) so the copied share link itself stays untouched. */
export type ShareTitleToken = {
  /** short id */ i: string;
  /** title */ t: string;
  /** signature (base64url, raw ECDSA r||s) */ s: string;
  /** expiry (epoch ms) */ e: number;
};

const enc = new TextEncoder();

function b64urlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): ArrayBuffer {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

/** The exact string that gets signed/verified. MUST match landing/share-cta.js. */
export function shareTitleMessage(claims: { shortId: string; title: string; exp: number }): string {
  return `${MESSAGE_PREFIX}\n${claims.shortId}\n${claims.title}\n${claims.exp}`;
}

/** Import the private signing key from a JWK string (env SHARE_TITLE_SIGNING_JWK).
 *  Returns null on any absence/parse/import failure so callers degrade to the
 *  unsigned fallback (login redirect) rather than throwing. */
export async function loadSigningKey(jwkString: string | undefined): Promise<CryptoKey | null> {
  if (!jwkString) return null;
  try {
    const jwk = JSON.parse(jwkString) as JsonWebKey;
    if (jwk.kty !== "EC" || !jwk.d) return null;
    return await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign"]
    );
  } catch {
    return null;
  }
}

/** Sign a title claim → a ready-to-serialize token. Caps the title so the
 *  signed value equals what the landing displays. */
export async function signShareTitle(
  key: CryptoKey,
  claims: ShareTitleClaims,
  now: number = Date.now()
): Promise<ShareTitleToken> {
  const title = claims.title.slice(0, MAX_TITLE_LEN);
  const exp = now + SHARE_TITLE_TTL_MS;
  const msg = enc.encode(shareTitleMessage({ shortId: claims.shortId, title, exp }));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, msg);
  return { i: claims.shortId, t: title, s: b64urlEncode(new Uint8Array(sig)), e: exp };
}

/** Verify a token against the public key (raw base64url, 65-byte uncompressed
 *  P-256 point). Mirrors landing/share-cta.js; kept here for the cross-check
 *  test and any server-side use. */
export async function verifyShareTitle(
  publicKeyRawB64url: string,
  token: ShareTitleToken,
  now: number = Date.now()
): Promise<boolean> {
  try {
    if (!token.i || typeof token.e !== "number" || now >= token.e) return false;
    const key = await crypto.subtle.importKey(
      "raw",
      b64urlDecode(publicKeyRawB64url),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const msg = enc.encode(shareTitleMessage({ shortId: token.i, title: token.t, exp: token.e }));
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      b64urlDecode(token.s),
      msg
    );
  } catch {
    return false;
  }
}
