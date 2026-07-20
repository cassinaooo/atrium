// @vitest-environment jsdom
//
// The landing page is a static site: query params on a landing visit
// (atriumreader.com/?utm_source=…&code=…) would die there — the CTA links are
// bare href="/app". landing/analytics.js forwards utm_*/ref/code onto every
// /app link so the app's proxy can capture them into the attribution cookie.
// This evaluates the real script against a mock landing DOM.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SCRIPT = readFileSync(join(__dirname, "../../landing/analytics.js"), "utf8");

function runLanding(search: string): void {
  // jsdom: location.search is settable only via replaceState on the same origin.
  window.history.replaceState(null, "", `/${search}`);
  document.body.innerHTML = `
    <a class="cta" href="/app">Try the app</a>
    <a class="cta" href="/app">Try the app</a>
    <a href="/privacy">Privacy</a>
  `;
  // The analytics half of the file no-ops off-prod (hostname gate), so
  // evaluating the whole file is safe here.
  new Function(SCRIPT)();
}

describe("landing attribution passthrough", () => {
  it("forwards utm_*/ref/code onto every /app CTA link", () => {
    runLanding("?utm_source=news&utm_campaign=launch&ref=abc&code=welcome&unrelated=x");
    const ctas = Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"));
    expect(ctas).toHaveLength(2);
    for (const a of ctas) {
      const url = new URL(a.getAttribute("href")!, "http://localhost");
      expect(url.pathname).toBe("/app");
      expect(url.searchParams.get("utm_source")).toBe("news");
      expect(url.searchParams.get("utm_campaign")).toBe("launch");
      expect(url.searchParams.get("ref")).toBe("abc");
      expect(url.searchParams.get("code")).toBe("welcome");
      // Unrelated params are NOT forwarded.
      expect(url.searchParams.get("unrelated")).toBeNull();
    }
    // Non-app links stay untouched.
    expect(document.querySelector('a[href="/privacy"]')).toBeTruthy();
  });

  it("leaves links untouched on a param-less visit", () => {
    runLanding("");
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.getAttribute("href")).toBe("/app");
    }
  });
});
