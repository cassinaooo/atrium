// @vitest-environment jsdom
//
// The landing page is a static site. landing/share-cta.js reads a share short
// id off the visit URL (?i=<short>), resolves its title from the app API
// (GET /app/api/share-title), and swaps the "Try the app" CTA to
// "Read: {Title}" pointing into the share deep link. This evaluates the REAL
// script against a mock landing DOM with a stubbed fetch.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const SCRIPT = readFileSync(join(__dirname, "../../landing/share-cta.js"), "utf8");

let fetchMock: ReturnType<typeof vi.fn>;

function mockTitle(title: string | null, ok = true) {
  fetchMock = vi.fn(async () => ({
    ok: ok && title !== null,
    json: async () => (title === null ? { error: "Not found" } : { title }),
  }));
  // @ts-expect-error test shim
  globalThis.fetch = fetchMock;
}

async function runLanding(search: string): Promise<void> {
  window.history.replaceState(null, "", `/${search}`);
  document.body.innerHTML = `
    <a class="cta" href="/app">Try the app</a>
    <a class="cta" href="/app">Try the app</a>
    <a href="/privacy">Privacy</a>
  `;
  new Function(SCRIPT)();
  // The swap is async (fetch); let microtasks drain.
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("landing share CTA", () => {
  beforeEach(() => mockTitle("On Attention"));

  it("swaps both CTAs to 'Read: {Title}' when the API returns a title", async () => {
    await runLanding("?i=kx7Qm2p&utm_source=share&utm_medium=copy_link&ref=zz");
    // Fetched by short id, shape-valid.
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0][0]).toBe("/app/api/share-title?i=kx7Qm2p");

    const ctas = Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"));
    expect(ctas).toHaveLength(2);
    for (const a of ctas) {
      expect(a.textContent).toBe("Read: On Attention");
      const url = new URL(a.getAttribute("href")!, "http://localhost");
      // Signed-out audience → login carrying the share callback (loop-safe).
      expect(url.pathname).toBe("/app/login");
      expect(url.searchParams.get("callbackUrl")).toBe("/i/kx7Qm2p");
      expect(url.searchParams.get("utm_source")).toBe("share");
      expect(url.searchParams.get("ref")).toBe("zz");
      expect(a.getAttribute("title")).toBe("On Attention");
    }
  });

  it("marks long titles for CSS ellipsis truncation", async () => {
    mockTitle("The Extraordinarily Long Title That Will Never Fit On One Line At All");
    await runLanding("?i=kx7Qm2p");
    const a = document.querySelector<HTMLAnchorElement>("a.cta")!;
    expect(a.classList.contains("cta--read")).toBe(true);
  });

  it("does NOT fetch or swap for a malformed short id (cheap client reject)", async () => {
    await runLanding("?i=not-a-valid-short-id");
    expect(fetchMock).not.toHaveBeenCalled();
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.textContent).toBe("Try the app");
      expect(a.getAttribute("href")).toBe("/app");
    }
  });

  it("leaves the CTA unchanged when the API 404s (unknown id)", async () => {
    mockTitle(null);
    await runLanding("?i=kx7Qm2p");
    expect(fetchMock).toHaveBeenCalledOnce();
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.textContent).toBe("Try the app");
      expect(a.getAttribute("href")).toBe("/app");
    }
  });

  it("leaves the CTA unchanged with no share id (plain visit)", async () => {
    await runLanding("");
    expect(fetchMock).not.toHaveBeenCalled();
    for (const a of Array.from(document.querySelectorAll<HTMLAnchorElement>("a.cta"))) {
      expect(a.textContent).toBe("Try the app");
      expect(a.getAttribute("href")).toBe("/app");
    }
  });
});
