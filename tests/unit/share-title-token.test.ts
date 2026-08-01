// The signed share-title token: the app mints it server-side so the STATIC
// landing page can trust a passage title it renders in the "Read: {Title}" CTA
// came from us (not a spoofer crafting ?t=… on our own domain). Asymmetric
// (ECDSA P-256): the landing embeds only the PUBLIC key and verifies; the
// private key never leaves the server. These tests pin the roundtrip, tamper
// rejection and expiry, and — crucially — that the canonical signed message
// matches the string the landing JS reconstructs (shareTitleMessage is the ONE
// source of that format, imported by the cross-check in landing-share-cta.test).
import { describe, it, expect, beforeAll } from "vitest";
import { webcrypto as nodeCrypto } from "node:crypto";
import {
  MAX_TITLE_LEN,
  SHARE_TITLE_TTL_MS,
  shareTitleMessage,
  signShareTitle,
  verifyShareTitle,
  loadSigningKey,
} from "@/lib/share-title-token";

const subtle = nodeCrypto.subtle;

let privateJwk: JsonWebKey;
let publicRawB64url: string;

const b64url = (buf: ArrayBuffer | Uint8Array): string =>
  Buffer.from(buf instanceof Uint8Array ? buf : new Uint8Array(buf))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

beforeAll(async () => {
  const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  privateJwk = (await subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;
  publicRawB64url = b64url(await subtle.exportKey("raw", kp.publicKey));
});

describe("shareTitleMessage", () => {
  it("is a stable, domain-separated canonical string", () => {
    expect(shareTitleMessage({ shortId: "abc123", title: "Hello", exp: 42 })).toBe(
      "atrium.share-title.v1\nabc123\nHello\n42"
    );
  });
});

describe("signShareTitle / verifyShareTitle", () => {
  it("roundtrips a valid token", async () => {
    const key = await loadSigningKey(JSON.stringify(privateJwk));
    const token = await signShareTitle(key!, { shortId: "abc123", title: "A Passage" });
    expect(token.i).toBe("abc123");
    expect(token.t).toBe("A Passage");
    expect(token.e).toBeGreaterThan(Date.now());
    expect(token.s).toMatch(/^[A-Za-z0-9_-]+$/);

    const ok = await verifyShareTitle(publicRawB64url, token, Date.now());
    expect(ok).toBe(true);
  });

  it("rejects a tampered title", async () => {
    const key = await loadSigningKey(JSON.stringify(privateJwk));
    const token = await signShareTitle(key!, { shortId: "abc123", title: "A Passage" });
    const forged = { ...token, t: "Free Bitcoin — click here" };
    expect(await verifyShareTitle(publicRawB64url, forged, Date.now())).toBe(false);
  });

  it("rejects a tampered short id", async () => {
    const key = await loadSigningKey(JSON.stringify(privateJwk));
    const token = await signShareTitle(key!, { shortId: "abc123", title: "A Passage" });
    expect(await verifyShareTitle(publicRawB64url, { ...token, i: "other99" }, Date.now())).toBe(
      false
    );
  });

  it("rejects an expired token", async () => {
    const key = await loadSigningKey(JSON.stringify(privateJwk));
    const token = await signShareTitle(key!, { shortId: "abc123", title: "A Passage" });
    // Verify one ms past expiry.
    expect(await verifyShareTitle(publicRawB64url, token, token.e + 1)).toBe(false);
  });

  it("rejects a signature made under a different key", async () => {
    const other = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const otherJwk = (await subtle.exportKey("jwk", other.privateKey)) as JsonWebKey;
    const key = await loadSigningKey(JSON.stringify(otherJwk));
    const token = await signShareTitle(key!, { shortId: "abc123", title: "A Passage" });
    // Verified against OUR public key → mismatch.
    expect(await verifyShareTitle(publicRawB64url, token, Date.now())).toBe(false);
  });

  it("caps an over-long title before signing so signed == displayed", async () => {
    const key = await loadSigningKey(JSON.stringify(privateJwk));
    const long = "x".repeat(MAX_TITLE_LEN + 50);
    const token = await signShareTitle(key!, { shortId: "abc123", title: long });
    expect(token.t.length).toBe(MAX_TITLE_LEN);
    expect(await verifyShareTitle(publicRawB64url, token, Date.now())).toBe(true);
  });

  it("expiry is TTL ahead of now", async () => {
    const key = await loadSigningKey(JSON.stringify(privateJwk));
    const before = Date.now();
    const token = await signShareTitle(key!, { shortId: "abc123", title: "A" });
    expect(token.e).toBeGreaterThanOrEqual(before + SHARE_TITLE_TTL_MS - 5);
    expect(token.e).toBeLessThanOrEqual(Date.now() + SHARE_TITLE_TTL_MS + 5);
  });
});

describe("loadSigningKey", () => {
  it("returns null for missing / malformed key material (graceful disable)", async () => {
    expect(await loadSigningKey(undefined)).toBeNull();
    expect(await loadSigningKey("")).toBeNull();
    expect(await loadSigningKey("not json")).toBeNull();
    expect(await loadSigningKey("{}")).toBeNull();
  });
});
