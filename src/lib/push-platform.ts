// Pure, browser-API-free decision logic for Web Push availability + key
// sanity. Kept separate from push-client.ts (which touches navigator/window) so
// the rules are exhaustively unit-testable, and so a misconfigured VAPID key or
// an un-installed iOS PWA becomes a LEGIBLE state instead of a swallowed throw.

// A valid VAPID public key is a base64url-encoded uncompressed P-256 public key:
// 65 bytes (0x04 || X[32] || Y[32]) → 87 base64url chars, no padding, starting
// with "B" (0x04 high nibble). This guards against the class of bug that silently
// broke prod push: an env var set to a PLACEHOLDER ("<PUBLIC_KEY>") or an
// otherwise malformed value, which used to reach `atob()` in the registrar and
// throw inside a swallowed try/catch — so no subscription was ever created and
// nothing surfaced. Now an invalid key is detectable and reportable up front.
const BASE64URL = /^[A-Za-z0-9_-]+$/;

export function isValidVapidPublicKey(key: string | null | undefined): boolean {
  if (typeof key !== "string" || !BASE64URL.test(key)) return false;
  // base64url with no padding: 87 chars encode 65 bytes (ceil(65*4/3) = 87).
  if (key.length !== 87) return false;
  return decodedByteLength(key) === 65;
}

// Bytes a base64url string decodes to, without needing atob/Buffer (pure).
function decodedByteLength(b64url: string): number {
  const len = b64url.length;
  // Each base64 char carries 6 bits; unpadded length n → floor(n*6/8) bytes.
  return Math.floor((len * 6) / 8);
}

export type PushPlatform = "ready" | "needs-install" | "unsupported";

export interface PushPlatformInput {
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  isIos: boolean;
  isStandalone: boolean;
}

/**
 * What is the Web Push availability of the current platform?
 *  • "ready"          — the Push/Notification/SW APIs are all present.
 *  • "needs-install"  — iOS Safari in a browser TAB. iOS exposes the Push API
 *    ONLY to a PWA added to the Home Screen (standalone display); in a tab the
 *    APIs are simply absent, so subscribing can never work until the user
 *    installs. This is a recoverable state, NOT "unsupported" — guide them to
 *    Add to Home Screen rather than show a dead toggle.
 *  • "unsupported"    — push genuinely isn't available (e.g. an old browser).
 */
export function pushPlatform(i: PushPlatformInput): PushPlatform {
  if (i.hasServiceWorker && i.hasPushManager && i.hasNotification) return "ready";
  if (i.isIos && !i.isStandalone) return "needs-install";
  return "unsupported";
}
