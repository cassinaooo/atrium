import { describe, it, expect } from "vitest";
import { safeInternalPath, signedInRedirectTarget } from "@/lib/login-redirect";

describe("safeInternalPath", () => {
  it("accepts same-origin relative paths", () => {
    expect(safeInternalPath("/inbox")).toBe("/inbox");
    expect(safeInternalPath("/i/abc1234?utm_source=share")).toBe("/i/abc1234?utm_source=share");
  });

  it("rejects absolute, protocol-relative and empty values", () => {
    expect(safeInternalPath("https://evil.com")).toBeNull();
    expect(safeInternalPath("//evil.com")).toBeNull();
    expect(safeInternalPath("")).toBeNull();
    expect(safeInternalPath(undefined)).toBeNull();
  });
});

// A SIGNED-IN visit to /login is (almost) always browser-back from a deep-link
// landing — the proxy never login-redirects a live session, so honoring an
// arbitrary callbackUrl would forward-loop the user back to the page they just
// left. Home is the right destination; the MCP OAuth authorize resume is the
// one deliberate exception (its grant must continue after sign-in).
describe("signedInRedirectTarget", () => {
  it("sends a share-link callbackUrl visitor to the Inbox (where the copy lives)", () => {
    expect(signedInRedirectTarget("/i/abc1234?ref=xyz")).toBe("/inbox");
    expect(signedInRedirectTarget("/i/abc1234")).toBe("/inbox");
    // an /inbox-ish prefix is not a share link
    expect(signedInRedirectTarget("/inboxything")).toBe("/");
  });

  it("sends other deep-link callbackUrl visitors home", () => {
    expect(signedInRedirectTarget("/inbox")).toBe("/");
    expect(signedInRedirectTarget("/passages/abc")).toBe("/");
  });

  it("sends a plain visit home", () => {
    expect(signedInRedirectTarget(undefined)).toBe("/");
  });

  it("follows the callback for the MCP OAuth authorize resume", () => {
    expect(signedInRedirectTarget("/api/oauth/authorize?client_id=x")).toBe(
      "/api/oauth/authorize?client_id=x"
    );
  });

  it("never follows an unsafe callback", () => {
    expect(signedInRedirectTarget("https://evil.com/api/oauth/authorize")).toBe("/");
  });
});
