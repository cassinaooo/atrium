import { test, expect } from "./_fixtures";

// The MCP connector's user-facing surface. The full OAuth + tool flow (DCR →
// consent → token → tools/call) is validated out-of-band against a prod build;
// here we assert the two things a spec can hold deterministically:
//   • the Settings "Connector" panel renders the server URL, per-client connect
//     steps (Claude / ChatGPT / Gemini), and a not-connected status for a fresh
//     user, and
//   • the OAuth authorization-server discovery document is served with the
//     correct /app-prefixed endpoints (so MCP clients can find it).

test.describe("MCP connector", () => {
  test("Settings shows the connector panel with URL, steps, and status", async ({
    page,
  }) => {
    await page.goto("/app/settings");

    const section = page.getByTestId("settings-section-mcp");
    await expect(section).toBeVisible();

    // The server URL a user pastes into their assistant.
    await expect(page.getByTestId("mcp-server-url")).toContainText(
      "/app/api/agents/v1/mcp"
    );

    // Per-client connect steps for all three target assistants.
    const steps = page.getByTestId("mcp-instructions");
    await expect(steps).toContainText("Claude");
    await expect(steps).toContainText("ChatGPT");
    await expect(steps).toContainText("Gemini");

    // A fresh worker user has no OAuth grant yet.
    await expect(page.getByTestId("mcp-status")).toHaveText(/Not connected/);
  });

  test("serves the OAuth authorization-server discovery document", async ({
    request,
  }) => {
    const res = await request.get(
      "/app/api/oauth/.well-known/oauth-authorization-server"
    );
    expect(res.ok()).toBeTruthy();

    const meta = await res.json();
    // Dynamic Client Registration + token endpoints, /app-prefixed so remote
    // clients (Claude/ChatGPT/Gemini) can register and exchange codes.
    expect(meta.registration_endpoint).toContain("/app/api/oauth/register");
    expect(meta.token_endpoint).toContain("/app/api/oauth/token");
    expect(meta.authorization_endpoint).toContain("/app/api/oauth/authorize");
  });
});
