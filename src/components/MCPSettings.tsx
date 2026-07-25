"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-fetch";

// The CONNECTOR section of Settings. Atrium runs a remote MCP server
// (docs/mcp-connector.md), so an AI assistant can save passages and Lists to
// your library. Connecting is a one-click OAuth flow inside the assistant, so
// this panel is mostly the server URL + how to add it in each app, plus a
// connected/disconnect control. Copy is plain and demo-led per the house style.

interface ConnectionStatus {
  connected: boolean;
  clientCount: number;
  lastConnectedAt: string | null;
}

// MCP endpoint path (under the /app basePath). The origin is filled in on mount.
const MCP_PATH = "/app/api/agents/v1/mcp";

export default function MCPSettings() {
  const [origin, setOrigin] = useState("");
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  const serverUrl = origin ? `${origin}${MCP_PATH}` : MCP_PATH;

  const loadStatus = useCallback(async () => {
    try {
      const res = await apiFetch("/api/mcp/connection");
      if (res.ok) setStatus((await res.json()) as ConnectionStatus);
    } catch {
      // Non-fatal: the panel still shows the URL + instructions.
    }
  }, []);

  useEffect(() => {
    // Wrapped in a function (not bare setState calls) to satisfy
    // react-hooks/set-state-in-effect, mirroring FeatureSettings.
    const init = () => {
      setOrigin(window.location.origin);
      void loadStatus();
    };
    init();
  }, [loadStatus]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(serverUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked — the URL is still selectable on screen
    }
  }

  async function disconnect() {
    setBusy(true);
    try {
      await apiFetch("/api/mcp/connection", { method: "DELETE" });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  const steps: { client: string; body: React.ReactNode }[] = [
    {
      client: "Claude (web or desktop)",
      body: (
        <>
          Settings → Connectors → <b>Add custom connector</b>, then paste the URL
          above and finish signing in.
        </>
      ),
    },
    {
      client: "Claude Code",
      body: <code className="mcp-code">claude mcp add --transport http atrium {serverUrl}</code>,
    },
    {
      client: "ChatGPT",
      body: (
        <>
          Turn on Developer mode, then Settings → Connectors → add the URL above.
        </>
      ),
    },
    {
      client: "Gemini CLI",
      body: <code className="mcp-code">gemini mcp add atrium {serverUrl} --transport http</code>,
    },
  ];

  return (
    <div
      data-testid="mcp-settings"
      style={{ display: "flex", flexDirection: "column", gap: 16, padding: 15 }}
    >
      <p style={{ fontSize: 12.5, color: "var(--muted)" }}>
        Ask an AI assistant to save passages to Atrium and organize them into
        Lists. Add this server, sign in once, and it works on your library.
      </p>

      {/* Server URL + copy */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 12.5, color: "var(--ink-soft)" }}>Server URL</span>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <code
            data-testid="mcp-server-url"
            className="mcp-code"
            style={{ flex: 1, overflowX: "auto", whiteSpace: "nowrap" }}
          >
            {serverUrl}
          </code>
          <button
            type="button"
            onClick={copyUrl}
            data-testid="mcp-copy-url"
            className="btn btn-ghost"
            style={{ fontSize: 13, padding: "6px 12px", flexShrink: 0 }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>

      {/* Connection status + disconnect */}
      <div
        style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}
      >
        <span data-testid="mcp-status" style={{ fontSize: 13.5, color: "var(--ink)" }}>
          {status?.connected
            ? `Connected (${status.clientCount} ${status.clientCount === 1 ? "client" : "clients"})`
            : "Not connected"}
        </span>
        {status?.connected && (
          <button
            type="button"
            onClick={disconnect}
            disabled={busy}
            data-testid="mcp-disconnect"
            className="btn btn-ghost"
            style={{ fontSize: 13, padding: "6px 12px", color: "var(--danger, #b3261e)" }}
          >
            {busy ? "Disconnecting…" : "Disconnect"}
          </button>
        )}
      </div>

      {/* Per-client connect steps */}
      <ul
        data-testid="mcp-instructions"
        style={{ display: "flex", flexDirection: "column", gap: 12, listStyle: "none" }}
      >
        {steps.map((s) => (
          <li key={s.client} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <span style={{ fontSize: 13.5, fontFamily: "var(--font-display)", color: "var(--ink)" }}>
              {s.client}
            </span>
            <span style={{ fontSize: 12.5, color: "var(--muted)", lineHeight: 1.5, wordBreak: "break-word" }}>
              {s.body}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
