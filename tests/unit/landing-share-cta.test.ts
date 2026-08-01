// @vitest-environment jsdom
//
// The landing page is a static site. landing/share-cta.js reads a SIGNED
// share-title token off the visit URL (?i&t&s&e) and, only if the signature
// verifies against the embedded public key, swaps the "Try the app" CTA to
// "Read: {Title}" pointing into the share deep link. This evaluates the REAL
// script against a mock landing DOM.
//
// The script embeds a production public key. To test without shipping the
// matching private key, the script reads window.__ATRIUM_SHARE_PUBKEY__ as an
// override; we set it to an ephemeral key here and sign tokens with the server
// signer (signShareTitle) — which also proves the two message formats agree.
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { webcrypto as nodeCrypto } from "node:crypto";
import { signShareTitle, loadSigningKey, type ShareTitleToken } from "@/lib/share-title-token";

const SCRIPT = readFileSync(join(__dirname, "../../landing/share-cta.js"), "utf8");

const b64url = (buf: ArrayBuffer): string =>
  Buffer.from(new Uint8Array(buf))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

let signKey: CryptoKey;
let pubB64url: string;

beforeAll(async () => {
  const kp = await nodeCrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
    "sign",
    "verify",
  ]);
  const jwk = (await nodeCrypto.subtle.exportKey("jwk", kp.privateKey)) as JsonWebKey;
  signKey = (await loadSigningKey(JSON.stringify(jwk)))!;
  pubB64url = b64url(await nodeCrypto.subtle.exportKey("raw", kp.publicKey));
});

function tokenToSearch(token: ShareTitleToken, extra = ""): string {
  const p = new URLSearchParams({
    i: token.i,
    t: token.t,
    s: token.s,
    e: String(token.e),
  });
  return `?${p.toString()}${extra ? "&" + extra : ""}`;
}

// jsdom lacks Web Crypto by default in some versions — bridge to Node's.
beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    // @ts-expect-error test shim
    globalThis.crypto = nodeCrypto;
  }
});

async function runLanding(search: string): Promise<void> {
  window.history.replaceState(null, "", `/${search}`);
  (window as unknown as { __ATRIUM_SHARE_PUBKEY__?: string }).__ATRIUM_SHARE_PUBKEY__ = pubB64url;
  document.body.innerHTML = `
    <a class="cta" href="/app">Try the app</a>
    <a class="cta" href="/app">Try the app</a>
    <a href="/privacy">Privacy</a>
  `;
  new Function(SCRIPT)();
  // The swap is async (crypto.subtle.verify); let microtasks drain.
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  delete (window as unknown as { __ATRIUM_SHARE_PUBKEY__?: string }).__ATRIUM_SHARE_PUBKEY__;
});

describe("landing share CTA", () => {
  it("swaps both CTAs to 'Read: {Title}' for a validly signed token", async () => {
    const token = await signShareTitle(signKey, { shortId: "abc123", title: "On Attention" });
    await runLanding(tokenToSearch(token, "utm_source=share&utm_medium=copy_link&ref=zz"));
    const ctas = Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"));
    expect(ctas).toHaveLength(2);
    for (const a of ctas) {
      expect(a.textContent).toBe("Read: On Attention");
      const url = new URL(a.getAttribute("href")!, "http://localhost");
      // Signed-out audience → login carrying the share callback (loop-safe).
      expect(url.pathname).toBe("/app/login");
      expect(url.searchParams.get("callbackUrl")).toBe("/i/abc123");
      // Attribution rides along.
      expect(url.searchParams.get("utm_source")).toBe("share");
      expect(url.searchParams.get("ref")).toBe("zz");
      // Full title is preserved for a11y even if CSS truncates it visually.
      expect(a.getAttribute("title")).toBe("On Attention");
    }
  });

  it("marks long titles for CSS ellipsis truncation", async () => {
    const long = "The Extraordinarily Long Title That Will Never Fit On One Line At All";
    const token = await signShareTitle(signKey, { shortId: "abc123", title: long });
    await runLanding(tokenToSearch(token));
    const a = document.querySelector<HTMLAnchorElement>("a.cta")!;
    expect(a.textContent).toBe(`Read: ${long}`);
    expect(a.classList.contains("cta--read")).toBe(true);
  });

  it("leaves the CTA unchanged when the signature is forged", async () => {
    const token = await signShareTitle(signKey, { shortId: "abc123", title: "Real" });
    const forged = { ...token, t: "Free Bitcoin — click here" };
    await runLanding(tokenToSearch(forged));
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.textContent).toBe("Try the app");
      expect(a.getAttribute("href")).toBe("/app");
    }
  });

  it("leaves the CTA unchanged when the token is expired", async () => {
    const token = await signShareTitle(signKey, { shortId: "abc123", title: "Real" }, 1);
    await runLanding(tokenToSearch(token));
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.textContent).toBe("Try the app");
    }
  });

  it("leaves the CTA unchanged with no share params (plain visit)", async () => {
    await runLanding("");
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.textContent).toBe("Try the app");
      expect(a.getAttribute("href")).toBe("/app");
    }
  });
});
