// Content-stable cache-bust token for a TTS clip URL (`?v=`), computed in the
// BROWSER (no node `crypto`). This is deliberately NOT the storage cache key: the
// `/api/snippets/[id]/tts` route derives the real Supabase-Storage key server-side
// from `?seg=N` (renderClip → audioCacheKey), so `?v=` only has to (a) change when
// the spoken text changes — so the browser refetches edited/refined audio — and
// (b) be identical for identical text across every client entry path (overlay AND
// the deep-link route, which both compute it here). A 53-bit non-crypto hash is
// ample for that; matching the server's sha256 hex byte-for-byte is unnecessary.
//
// cyrb53 (public domain) — fast, deterministic, isomorphic. Returns base-36.
export function clipVersion(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(36);
}
