// The OAuth authorization-server `/authorize` endpoint is the ONE endpoint an MCP
// client (Claude) navigates a BROWSER to. When @mcpauth/auth rejects the request
// (invalid_client, invalid_request, an unexpected server_error, …) it answers with
// a raw JSON body like `{"error":"invalid_client",…}`. A browser / in-app webview
// renders that as a dead "this page is unavailable / may have been moved
// permanently" error with no explanation and no way back — exactly the symptom
// reported for the claude.ai connect flow.
//
// The route must therefore render browser-facing `/authorize` errors as a legible
// branded HTML page (with the reason + a link back to the app), while leaving the
// machine-readable JSON intact for non-browser (Accept: application/json) callers
// and for every other endpoint (/token, /register, /revoke, discovery). It must
// also LOG the outcome so a failure is diagnosable from the server logs (the OAuth
// route previously emitted nothing).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { handlers, mcpAuthConfig } = vi.hoisted(() => ({
  handlers: { GET: vi.fn(), POST: vi.fn(), OPTIONS: vi.fn() },
  mcpAuthConfig: { issuerUrl: "https://atriumreader.com", issuerPath: "/app/api/oauth" },
}));

vi.mock("@/mcpauth", () => ({ handlers, mcpAuthConfig }));

const logger = vi.hoisted(() => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));
vi.mock("@/lib/logger", () => ({ logger }));

import { GET } from "@/app/api/oauth/[...route]/route";

function ctx(route: string[]) {
  return { params: Promise.resolve({ route }) };
}
function req(accept: string, path = "authorize") {
  return new NextRequest(
    `https://atriumreader.com/app/api/oauth/${path}?client_id=deadbeef&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback`,
    { headers: { accept } }
  );
}
function jsonError() {
  return new Response(
    JSON.stringify({ error: "invalid_client", error_description: "Client not found." }),
    { status: 400, headers: { "content-type": "application/json" } }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /authorize — browser-facing error rendering", () => {
  it("renders a browser (Accept: text/html) error as an HTML page, not raw JSON", async () => {
    handlers.GET.mockResolvedValue(jsonError());
    const res = await GET(req("text/html"), ctx(["authorize"]));
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    const body = await res.text();
    expect(body).toMatch(/<html/i);
    // The failure reason is surfaced to the user, not hidden.
    expect(body).toContain("Client not found.");
    // …and a way back into the app (the issuer origin) is offered.
    expect(body).toContain("https://atriumreader.com");
    // The raw OAuth JSON must NOT be what the browser receives.
    expect(body).not.toMatch(/^\s*\{\s*"error"/);
  });

  it("preserves the error status code on the HTML page", async () => {
    handlers.GET.mockResolvedValue(jsonError());
    const res = await GET(req("text/html"), ctx(["authorize"]));
    expect(res.status).toBe(400);
  });

  it("leaves the JSON body intact for a non-browser (Accept: application/json) caller", async () => {
    handlers.GET.mockResolvedValue(jsonError());
    const res = await GET(req("application/json"), ctx(["authorize"]));
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    const body = await res.json();
    expect(body).toEqual({ error: "invalid_client", error_description: "Client not found." });
  });

  it("passes a successful consent page (200) straight through", async () => {
    const consent = new Response("<!DOCTYPE html><html><body>Authorize Access</body></html>", {
      status: 200,
      headers: { "content-type": "text/html" },
    });
    handlers.GET.mockResolvedValue(consent);
    const res = await GET(req("text/html"), ctx(["authorize"]));
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("Authorize Access");
  });

  it("does NOT HTML-wrap a non-authorize endpoint error (e.g. a discovery/JSON endpoint)", async () => {
    handlers.GET.mockResolvedValue(jsonError());
    const res = await GET(req("text/html", "token"), ctx(["token"]));
    // /token etc. stay machine-readable regardless of Accept.
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
  });

  it("logs the request and the response outcome (diagnosability)", async () => {
    handlers.GET.mockResolvedValue(jsonError());
    await GET(req("text/html"), ctx(["authorize"]));
    const messages = logger.info.mock.calls.map((c) => c[0]).concat(logger.warn.mock.calls.map((c) => c[0]));
    expect(messages.some((m) => /oauth\.(request|response|authorize)/.test(m))).toBe(true);
  });
});

describe("GET /authorize — consent form action points at /app (no apex 308 re-POST)", () => {
  function consentPage(action: string) {
    return new Response(
      `<!DOCTYPE html><html><body><form method="POST" action="${action}">` +
        `<button name="allow" value="true">Allow</button></form></body></html>`,
      { status: 200, headers: { "content-type": "text/html" } }
    );
  }

  it("rewrites an absolute apex action to the /app route", async () => {
    handlers.GET.mockResolvedValue(
      consentPage("https://atriumreader.com/api/oauth/authorize?client_id=x&state=y")
    );
    const res = await GET(req("text/html"), ctx(["authorize"]));
    const body = await res.text();
    expect(body).toContain('action="https://atriumreader.com/app/api/oauth/authorize?client_id=x&state=y"');
    // No apex (non-/app) action left to force a 308 re-POST.
    expect(body).not.toContain('action="https://atriumreader.com/api/oauth/');
  });

  it("rewrites a relative apex action to the /app route", async () => {
    handlers.GET.mockResolvedValue(consentPage("/api/oauth/authorize?client_id=x"));
    const res = await GET(req("text/html"), ctx(["authorize"]));
    expect(await res.text()).toContain('action="/app/api/oauth/authorize?client_id=x"');
  });

  it("leaves an already-/app action untouched", async () => {
    handlers.GET.mockResolvedValue(
      consentPage("https://atriumreader.com/app/api/oauth/authorize?client_id=x")
    );
    const res = await GET(req("text/html"), ctx(["authorize"]));
    const body = await res.text();
    expect(body).toContain('action="https://atriumreader.com/app/api/oauth/authorize?client_id=x"');
    expect(body).not.toContain("/app/app/");
  });
});

describe("GET /authorize — thrown handler (500)", () => {
  it("renders the HTML error page for a browser when the handler throws", async () => {
    handlers.GET.mockRejectedValue(new Error("boom"));
    const res = await GET(req("text/html"), ctx(["authorize"]));
    expect(res.status).toBe(500);
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(await res.text()).toMatch(/<html/i);
  });

  it("re-throws for a machine caller so the framework error contract is unchanged", async () => {
    handlers.GET.mockRejectedValue(new Error("boom"));
    await expect(GET(req("application/json"), ctx(["authorize"]))).rejects.toThrow("boom");
  });
});
