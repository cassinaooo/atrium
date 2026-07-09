// Env bridge for the MCP connector's OAuth server.
//
// We expose the operator-facing secret as MCP_AUTH_SECRET (consistent with
// MCP_ISSUER_URL and the app's other MCP_* vars), but @mcpauth/auth reads
// `process.env.MCPAUTH_SECRET` HARDCODED at module load (its internalState.js).
// This module copies one to the other and MUST run before @mcpauth/auth is
// imported — it is kept as the FIRST import in src/mcpauth.ts (ES modules
// evaluate imported modules in source order), and mcpauth is only ever loaded
// through src/mcpauth.ts. An explicitly-set MCPAUTH_SECRET still wins.
if (!process.env.MCPAUTH_SECRET && process.env.MCP_AUTH_SECRET) {
  process.env.MCPAUTH_SECRET = process.env.MCP_AUTH_SECRET;
}

export {};
