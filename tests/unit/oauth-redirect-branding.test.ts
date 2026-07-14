import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The Google account-chooser / consent screen renders "to continue to <X>",
// where <X> is the registrable domain of the OAuth redirect_uri Google was
// handed. NextAuth builds that redirect_uri from AUTH_REDIRECT_PROXY_URL, which
// terraform sets from `local.proxy_url` in env_vars.tf. Point it at the OWNED
// brand domain (atriumreader.com) so Google shows the brand — NOT the throwaway
// `reader-app-six-tau.vercel.app` Vercel domain, which leaks into the sign-in UI.
//
// This guard fails the build if the OAuth redirect ever reverts to a bare
// *.vercel.app host (the regression that put the raw deploy domain on Google's
// screen). The matching Google Cloud Console redirect-URI registration is an
// owner step documented in docs/oauth-branding.md — code alone can't complete it.
const ENV_VARS_TF = readFileSync(
  resolve(__dirname, "../../terraform/env_vars.tf"),
  "utf8",
);

// Pull the proxy_url local out so we assert on the OAuth redirect specifically,
// not merely that the domain appears somewhere in the file.
const proxyUrl = ENV_VARS_TF.match(/proxy_url\s*=\s*"([^"]*)"/)?.[1] ?? "";

describe("OAuth redirect proxy is branded (atriumreader.com, not the vercel domain)", () => {
  it("defines a proxy_url", () => {
    expect(proxyUrl).not.toBe("");
  });

  it("points the OAuth redirect at the owned brand domain", () => {
    expect(proxyUrl).toBe("https://atriumreader.com/api/auth");
  });

  it("does NOT leak a bare *.vercel.app host into the OAuth redirect", () => {
    // A *.vercel.app redirect host is exactly what Google echoes as
    // "to continue to reader-app-six-tau.vercel.app" on the sign-in screen.
    expect(proxyUrl).not.toMatch(/\.vercel\.app/);
  });

  it("has no lingering reader-app-six-tau reference anywhere in env_vars.tf", () => {
    expect(ENV_VARS_TF).not.toMatch(/reader-app-six-tau/);
  });
});
