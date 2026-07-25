// The public origin agent-facing URLs are built on: the canonical domain in
// prod (MCP_ISSUER_URL), the per-deploy URL on preview (VERCEL_URL), localhost
// in dev. Shared by the MCP tools (import endpoint, skill URLs) and the
// skill-serving index route.

export function issuerOrigin(): string {
  return (
    process.env.MCP_ISSUER_URL ??
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")
  ).replace(/\/$/, "");
}
