-- ============================================================
-- MCP connector: OAuth 2.1 authorization-server tables.
-- ============================================================
-- The MCP remote server (docs/mcp-connector.md) delegates its OAuth
-- authorization server to the self-hosted OSS library `@mcpauth/auth`. That
-- library's Postgres store (`@mcpauth/auth/stores/postgres`, a kysely adapter)
-- reads/writes these three tables. This migration replicates the schema its
-- own migration generator (`packages/mcpauth/src/migrations/schema.ts`) emits
-- for the `postgres` dialect, with three deliberate hardenings:
--
--   1. timestamps are `timestamptz` (the generator uses bare `timestamp`).
--      The library round-trips plain `Date` objects, and our mcpauth pool is
--      given its own Date-returning type parser (src/mcpauth.ts) — the app's
--      GLOBAL pg parser re-emits timestamps as ISO strings (src/lib/pg.ts),
--      which would make the library's `new Date() > expiresAt` checks silently
--      always-false (tokens/codes would never expire). timestamptz keeps the
--      instant unambiguous across that boundary.
--   2. `id` primary keys default to `gen_random_uuid()::text` as a safety net
--      (the storage layer supplies string ids itself; the default only ever
--      fills in if a future code path omits one).
--   3. UNIQUE on the adapter's natural lookup keys (authorization_code,
--      access_token) — both add the index those hot `findOne`s need.
--
-- Accessed only by the postgres owner role (bypasses RLS, like every other
-- table here). RLS is enabled with NO policies so these secret-bearing rows can
-- never leak through PostgREST (anon/authenticated) — defence-in-depth.

-- OAuth clients (dynamically registered per MCP client via RFC 7591 DCR).
create table if not exists oauth_client (
  id text primary key default gen_random_uuid()::text,
  client_id text not null unique,
  client_secret text,
  token_endpoint_auth_method text not null,
  name text not null,
  description text,
  logo_uri text,
  -- Native text[] (NOT jsonb): the @mcpauth/auth kysely adapter inserts these as
  -- raw JS string arrays, which node-postgres serialises as Postgres array
  -- literals — a jsonb column rejects those ("invalid input syntax for type json").
  redirect_uris text[] not null,
  grant_types text[] not null,
  scope text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Short-lived authorization codes (PKCE). `client_id` here is the client's
-- internal `id` (FK), not its OAuth client_id string.
create table if not exists oauth_authorization_code (
  id text primary key default gen_random_uuid()::text,
  authorization_code text not null unique,
  expires_at timestamptz not null,
  redirect_uri text not null,
  scope text,
  authorization_details jsonb,
  code_challenge text,
  code_challenge_method text,
  client_id text not null references oauth_client(id) on delete cascade,
  user_id text not null,
  created_at timestamptz not null default now()
);

-- Issued access + refresh tokens. `user_id` is the Atrium google_id captured
-- from the NextAuth session at /authorize (src/mcpauth.ts authenticateUser).
create table if not exists oauth_token (
  id text primary key default gen_random_uuid()::text,
  access_token text not null unique,
  access_token_expires_at timestamptz not null,
  refresh_token text unique,
  refresh_token_expires_at timestamptz,
  scope text,
  authorization_details jsonb,
  client_id text not null references oauth_client(id) on delete cascade,
  user_id text not null,
  created_at timestamptz not null default now()
);

-- FK + "disconnect this user" (delete all of a user's tokens) lookups.
create index if not exists oauth_authorization_code_client on oauth_authorization_code (client_id);
create index if not exists oauth_token_client on oauth_token (client_id);
create index if not exists oauth_token_user on oauth_token (user_id);

alter table oauth_client enable row level security;
alter table oauth_authorization_code enable row level security;
alter table oauth_token enable row level security;
