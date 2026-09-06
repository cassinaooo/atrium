// Attribution capture (marketing links): pure helpers behind the proxy + signup
// persistence. The canonical link is
//   https://atrm.app/i/xpto?utm_source=ref&ref=xxxxxxx&code=welcome
// — utm_*/ref/code must survive the OAuth round-trip (cookie) and persist to the
// users row at signup.
import { describe, it, expect } from "vitest";
import {
  ATTRIBUTION_COOKIE,
  extractAttribution,
  parseAttribution,
  serializeAttribution,
  decideProxyAction,
  type Attribution,
} from "@/lib/attribution";

const NOW = Date.parse("2026-07-16T12:00:00.000Z");

describe("extractAttribution", () => {
  it("captures utm_*, ref and code with the landing path + timestamp", () => {
    const params = new URLSearchParams(
      "utm_source=ref&utm_medium=social&utm_campaign=launch&utm_term=t&utm_content=c&ref=xxxxxxx&code=welcome"
    );
    const a = extractAttribution(params, "/i/xpto", NOW);
    expect(a).toEqual({
      utm_source: "ref",
      utm_medium: "social",
      utm_campaign: "launch",
      utm_term: "t",
      utm_content: "c",
      ref: "xxxxxxx",
      code: "welcome",
      landing_path: "/i/xpto",
      captured_at: "2026-07-16T12:00:00.000Z",
    });
  });

  it("returns null when no attribution params are present", () => {
    expect(extractAttribution(new URLSearchParams(""), "/", NOW)).toBeNull();
    expect(extractAttribution(new URLSearchParams("v=1&seg=2"), "/snippets/x", NOW)).toBeNull();
  });

  it("drops empty/whitespace values and unknown utm params", () => {
    const a = extractAttribution(
      new URLSearchParams("utm_source=news&utm_medium=%20%20&utm_nope=x&ref="),
      "/",
      NOW
    );
    expect(a).toMatchObject({ utm_source: "news" });
    expect(a).not.toHaveProperty("utm_medium");
    expect(a).not.toHaveProperty("utm_nope");
    expect(a).not.toHaveProperty("ref");
  });

  it("truncates oversized values so a junk link can't bloat the cookie", () => {
    const long = "x".repeat(500);
    const a = extractAttribution(new URLSearchParams(`utm_source=${long}`), "/", NOW);
    expect(a?.utm_source).toHaveLength(200);
  });
});

describe("parseAttribution / serializeAttribution", () => {
  it("round-trips", () => {
    const a: Attribution = {
      utm_source: "ref",
      ref: "xxxxxxx",
      code: "welcome",
      landing_path: "/i/xpto",
      captured_at: "2026-07-16T12:00:00.000Z",
    };
    expect(parseAttribution(serializeAttribution(a))).toEqual(a);
  });

  it("rejects garbage without throwing", () => {
    expect(parseAttribution(undefined)).toBeNull();
    expect(parseAttribution("")).toBeNull();
    expect(parseAttribution("not json")).toBeNull();
    expect(parseAttribution("[1,2]")).toBeNull();
    expect(parseAttribution('{"utm_source":42}')).toBeNull();
  });

  it("keeps only known string keys and requires at least one attribution key", () => {
    const parsed = parseAttribution(
      '{"utm_source":"a","evil":"x","captured_at":"2026-01-01T00:00:00.000Z"}'
    );
    expect(parsed).toEqual({ utm_source: "a", captured_at: "2026-01-01T00:00:00.000Z" });
    // Metadata alone (no utm/ref/code) is not attribution.
    expect(parseAttribution('{"captured_at":"2026-01-01T00:00:00.000Z"}')).toBeNull();
    expect(parseAttribution('{"landing_path":"/x"}')).toBeNull();
  });
});

describe("decideProxyAction", () => {
  const base = {
    path: "/i/xpto",
    search: new URLSearchParams("utm_source=ref&ref=xxxxxxx&code=welcome"),
    hasSession: false,
    disableAuth: false,
    inApp: true,
    now: NOW,
  };

  it("captures attribution and redirects an anonymous hit to login with the full target preserved", () => {
    const d = decideProxyAction(base);
    expect(d.capture?.utm_source).toBe("ref");
    expect(d.capture?.ref).toBe("xxxxxxx");
    expect(d.capture?.code).toBe("welcome");
    expect(d.loginRedirect).toBe(
      `/login?callbackUrl=${encodeURIComponent("/i/xpto?utm_source=ref&ref=xxxxxxx&code=welcome")}`
    );
  });

  it("does not redirect when a session cookie is present", () => {
    const d = decideProxyAction({ ...base, hasSession: true });
    expect(d.loginRedirect).toBeNull();
    expect(d.capture).not.toBeNull(); // last-touch capture still happens
  });

  it("does not redirect under DISABLE_AUTH (test stub sessions have no cookie)", () => {
    expect(decideProxyAction({ ...base, disableAuth: true }).loginRedirect).toBeNull();
  });

  it("never login-redirects public pages or requests outside the app basePath", () => {
    for (const path of [
      "/login",
      "/privacy",
      "/terms",
      // The book reader subtree is public (shareable with the open web).
      "/books/translations/historyes-of-troye",
    ]) {
      expect(decideProxyAction({ ...base, path }).loginRedirect).toBeNull();
    }
    // …but a lookalike prefix outside the subtree is NOT public.
    expect(decideProxyAction({ ...base, path: "/bookshelf" }).loginRedirect).not.toBeNull();
    // Apex requests (landing rewrite) must pass through untouched — a redirect
    // here would break the logged-out landing page — but capture still happens.
    const apex = decideProxyAction({ ...base, path: "/", inApp: false });
    expect(apex.loginRedirect).toBeNull();
    expect(apex.capture?.code).toBe("welcome");
  });

  it("captures nothing on a plain visit", () => {
    const d = decideProxyAction({ ...base, search: new URLSearchParams("") });
    expect(d.capture).toBeNull();
    // ...but auth still applies.
    expect(d.loginRedirect).toBe(`/login?callbackUrl=${encodeURIComponent("/i/xpto")}`);
  });
});

describe("cookie name", () => {
  it("is stable (persisted in browsers; renaming orphans captured attributions)", () => {
    expect(ATTRIBUTION_COOKIE).toBe("atrium_attr");
  });
});
