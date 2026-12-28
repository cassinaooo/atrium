import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// The Google account-chooser / consent screen renders "to continue to <X>",
// where <X> is the registrable domain of the OAuth redirect_uri Google was
// handed. NextAuth builds that redirect_uri from AUTH_REDIRECT_PROXY_URL, which
// terraform sets from `local.proxy_url` in terraform/app/env_vars.tf. It must
// derive from `var.app_domain` (the operator's owned brand domain), NEVER a
// hardcoded *.vercel.app deploy host.
const ENV_VARS_TF = readFileSync(
  resolve(__dirname, "../../terraform/app/env_vars.tf"),
  "utf8",
);

const proxyLine = ENV_VARS_TF.match(/proxy_url\s*=\s*(.+)/)?.[1]?.trim() ?? "";

describe("OAuth redirect proxy is branded (var.app_domain, never a vercel.app host)", () => {
  it("defines a proxy_url derived from var.app_domain", () => {
    expect(proxyLine).toContain("var.app_domain");
    expect(proxyLine).toContain("/api/auth");
  });

  it("does NOT leak a hardcoded *.vercel.app host into proxy_url", () => {
    expect(proxyLine).not.toMatch(/\.vercel\.app/);
  });

  it("has no hardcoded deploy subdomain anywhere in env_vars.tf", () => {
    expect(ENV_VARS_TF).not.toMatch(/https:\/\/[^"\s]+\.vercel\.app/);
  });
});
