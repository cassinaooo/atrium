// The signed-out /i/<short> warm-landing redirect. A signed-out opener of a
// share deep link is sent to the landing page carrying a SIGNED title token so
// the CTA can read "Read: {Title}"; if we can't sign (no key) or have no title,
// the caller falls back to the plain login redirect. These pin the URL shape
// and the graceful-null fallbacks.
import { describe, it, expect, beforeAll } from "vitest";
import { webcrypto as nodeCrypto } from "node:crypto";
import { loadSigningKey, verifyShareTitle } from "@/lib/share-title-token";
import { buildWarmShareRedirect } from "@/lib/share-warm-redirect";

let privateJwk: string;
let pubB64url: string;

const b64url = (buf: ArrayBuffer): string =>
  Buffer.from(new Uint8Array(buf))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

beforeAll(async () => {
  const kp = await nodeCrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  privateJwk = JSON.stringify(await nodeCrypto.subtle.exportKey("jwk", kp.privateKey));
  pubB64url = b64url(await nodeCrypto.subtle.exportKey("raw", kp.publicKey));
});

describe("buildWarmShareRedirect", () => {
  it("returns a signed landing URL, forwarding attribution", async () => {
    const key = await loadSigningKey(privateJwk);
    const url = await buildWarmShareRedirect({
      shortId: "abc123",
      title: "On Attention",
      origin: "https://atriumreader.com",
      key,
      search: new URLSearchParams("utm_source=share&utm_medium=copy_link&ref=zz&other=x"),
    });
    expect(url).not.toBeNull();
    const u = new URL(url!);
    expect(u.origin).toBe("https://atriumreader.com");
    expect(u.pathname).toBe("/");
    expect(u.searchParams.get("i")).toBe("abc123");
    expect(u.searchParams.get("t")).toBe("On Attention");
    expect(u.searchParams.get("utm_source")).toBe("share");
    expect(u.searchParams.get("ref")).toBe("zz");
    // Non-attribution params are not forwarded.
    expect(u.searchParams.get("other")).toBeNull();

    // The emitted token verifies against the public key.
    const token = {
      i: u.searchParams.get("i")!,
      t: u.searchParams.get("t")!,
      s: u.searchParams.get("s")!,
      e: Number(u.searchParams.get("e")),
    };
    expect(await verifyShareTitle(pubB64url, token, Date.now())).toBe(true);
  });

  it("returns null when there is no signing key (graceful fallback)", async () => {
    const url = await buildWarmShareRedirect({
      shortId: "abc123",
      title: "On Attention",
      origin: "https://atriumreader.com",
      key: null,
      search: new URLSearchParams(),
    });
    expect(url).toBeNull();
  });

  it("returns null when there is no title", async () => {
    const key = await loadSigningKey(privateJwk);
    const url = await buildWarmShareRedirect({
      shortId: "abc123",
      title: null,
      origin: "https://atriumreader.com",
      key,
      search: new URLSearchParams(),
    });
    expect(url).toBeNull();
  });

  it("returns null without a usable origin", async () => {
    const key = await loadSigningKey(privateJwk);
    const url = await buildWarmShareRedirect({
      shortId: "abc123",
      title: "On Attention",
      origin: "",
      key,
      search: new URLSearchParams(),
    });
    expect(url).toBeNull();
  });
});
