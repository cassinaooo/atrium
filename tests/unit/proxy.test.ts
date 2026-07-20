// The proxy (Next 16's renamed middleware) is the attribution-capture +
// login-redirect seam. These tests pin (a) the matcher — pages yes; api,
// static assets and files no — and (b) the adapter behavior: Set-Cookie on a
// param-bearing visit (last-touch overwrite) and the callbackUrl-preserving
// login redirect for anonymous app hits.
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
// This Next build still exports the util under its pre-rename (middleware) name.
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import proxy, { config } from "@/proxy";
import { ATTRIBUTION_COOKIE, parseAttribution } from "@/lib/attribution";

const nextConfig = {};

function matches(url: string): boolean {
  return unstable_doesMiddlewareMatch({ config, nextConfig, url });
}

describe("proxy matcher", () => {
  it("runs on page routes", () => {
    expect(matches("/")).toBe(true);
    expect(matches("/i/xpto")).toBe(true);
    expect(matches("/settings")).toBe(true);
    expect(matches("/snippets/abc")).toBe(true);
  });

  it("skips api, next internals and static files", () => {
    expect(matches("/api/snippets")).toBe(false);
    expect(matches("/_next/static/chunks/main.js")).toBe(false);
    expect(matches("/icons/icon-192.png")).toBe(false);
    expect(matches("/sw.js")).toBe(false);
  });
});

describe("proxy adapter", () => {
  const OLD_DISABLE_AUTH = process.env.DISABLE_AUTH;
  beforeEach(() => {
    delete process.env.DISABLE_AUTH;
  });
  afterEach(() => {
    if (OLD_DISABLE_AUTH === undefined) delete process.env.DISABLE_AUTH;
    else process.env.DISABLE_AUTH = OLD_DISABLE_AUTH;
  });

  function req(url: string, cookies: Record<string, string> = {}): NextRequest {
    const r = new NextRequest(new URL(url, "http://localhost:3000"));
    for (const [k, v] of Object.entries(cookies)) r.cookies.set(k, v);
    return r;
  }

  it("sets the attribution cookie on a param-bearing visit", async () => {
    const res = await proxy(
      req("/app/i/xpto?utm_source=ref&ref=xxxxxxx&code=welcome", {
        "authjs.session-token": "t",
      })
    );
    const cookie = res!.cookies.get(ATTRIBUTION_COOKIE);
    expect(cookie).toBeTruthy();
    const parsed = parseAttribution(cookie!.value);
    expect(parsed).toMatchObject({
      utm_source: "ref",
      ref: "xxxxxxx",
      code: "welcome",
      landing_path: "/i/xpto",
    });
  });

  it("does not touch cookies on a plain visit", async () => {
    const res = await proxy(req("/app/settings", { "authjs.session-token": "t" }));
    expect(res!.cookies.get(ATTRIBUTION_COOKIE)).toBeUndefined();
  });

  it("redirects an anonymous app hit to login, preserving the target (stripped of the basePath)", async () => {
    const res = await proxy(req("/app/i/xpto?utm_source=ref&code=welcome"));
    expect(res!.status).toBeGreaterThanOrEqual(302);
    expect(res!.status).toBeLessThan(400);
    const loc = new URL(res!.headers.get("location")!);
    expect(loc.pathname).toBe("/app/login");
    expect(loc.searchParams.get("callbackUrl")).toBe("/i/xpto?utm_source=ref&code=welcome");
    // The capture must ride on the redirect response too.
    expect(res!.cookies.get(ATTRIBUTION_COOKIE)).toBeTruthy();
  });

  it("lets authenticated and DISABLE_AUTH traffic through", async () => {
    const authed = await proxy(req("/app/", { "__Secure-authjs.session-token": "t" }));
    expect(authed!.headers.get("location")).toBeNull();

    process.env.DISABLE_AUTH = "true";
    const stubbed = await proxy(req("/app/"));
    expect(stubbed!.headers.get("location")).toBeNull();
  });

  it("never redirects apex (landing) requests, but still captures", async () => {
    const res = await proxy(req("/?utm_source=landing&code=welcome"));
    expect(res!.headers.get("location")).toBeNull();
    expect(res!.cookies.get(ATTRIBUTION_COOKIE)).toBeTruthy();
  });

  it("keeps login/legal pages reachable when signed out", async () => {
    for (const p of ["/app/login", "/app/privacy", "/app/terms"]) {
      const res = await proxy(req(p));
      expect(res!.headers.get("location")).toBeNull();
    }
  });
});
