import { Pool, types, type PoolClient, type QueryResultRow } from "pg";

// Direct-Postgres data seam (feature/direct-pg). Replaces the per-call
// PostgREST/HTTP round-trip (supabase-js `createServiceClient().from(...)`) with
// a pooled, same-region connection — recovering the ~150–300ms PostgREST hop on
// every query. Only the DATA path changes; Supabase Storage (audio cache,
// alignment sidecars) still goes through supabase-js.
//
// CONNECTION: `DATABASE_URL`. In production this is the Supabase Supavisor
// **transaction pooler** (`...pooler.supabase.com:6543/...`), which multiplexes
// the many short-lived serverless invocations onto a small backend pool. Locally
// it's the direct stack URL from `/start-supabase`. We connect as the database
// owner (`postgres`), which — being the table owner — BYPASSES RLS, exactly like
// the old service-role key did, so behavior is identical.
//
// Transaction-pooling caveat: server-side prepared statements aren't supported.
// node-postgres only uses them when a query is given a `name`, which we never do
// (all queries are anonymous parameterized text), so this is safe as written.

// node-postgres parses `timestamptz`/`timestamp` into JS Date objects by
// default. The PostgREST/HTTP contract (and our Item/Snippet/... interfaces,
// typed `created_at: string`) is ISO-8601 strings. Re-emit timestamps as ISO
// strings so the returned shape matches the old path and the `string` types
// stay honest. (Uses node-postgres's own robust parser, then `.toISOString()`.)
const TIMESTAMPTZ_OID = 1184;
const TIMESTAMP_OID = 1114;
function isoStringParser(oid: number) {
  const base = types.getTypeParser(oid) as (v: string) => Date;
  return (raw: string | null): string | null =>
    raw === null ? null : base(raw).toISOString();
}
types.setTypeParser(TIMESTAMPTZ_OID, isoStringParser(TIMESTAMPTZ_OID));
types.setTypeParser(TIMESTAMP_OID, isoStringParser(TIMESTAMP_OID));

function requireEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

// A connection string is "local" when it points at a loopback host — those
// stacks don't speak TLS; everything else (the Supabase pooler) requires it.
function needsSsl(connectionString: string): boolean {
  return !/@(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(connectionString);
}

// Cache the pool on the module — and additionally on globalThis so Next.js dev
// HMR / Fast Refresh (which re-evaluates modules) doesn't leak a new pool on
// every reload. On serverless, each warm instance reuses its module-scope pool
// across invocations.
const globalForPg = globalThis as unknown as { __pgPool?: Pool };

export function getPool(): Pool {
  if (globalForPg.__pgPool) return globalForPg.__pgPool;
  const connectionString = requireEnv("DATABASE_URL");
  const pool = new Pool({
    connectionString,
    ssl: needsSsl(connectionString) ? { rejectUnauthorized: false } : undefined,
    // Small per-instance ceiling: the Supavisor transaction pooler does the real
    // multiplexing, so each serverless instance needs only a handful. Tunable.
    max: Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  globalForPg.__pgPool = pool;
  return pool;
}

// Run a parameterized query and return all rows.
export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<T[]> {
  const res = await getPool().query<T>(text, params as never[]);
  return res.rows;
}

// Run a query expected to match at most one row; returns that row or null.
export async function queryOne<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<T | null> {
  const res = await getPool().query<T>(text, params as never[]);
  return res.rows[0] ?? null;
}

// Run a write and return the number of affected rows.
export async function execute(text: string, params?: unknown[]): Promise<number> {
  const res = await getPool().query(text, params as never[]);
  return res.rowCount ?? 0;
}

// Build a parameterized `col = $n` SET clause from a patch object, restricted to
// an allow-list of columns (so callers can pass a partial patch straight through
// without hand-writing the column list). Returns the clause and the ordered
// values, params numbered from $1; an empty clause means nothing to set.
export function buildSet<T extends Record<string, unknown>>(
  patch: T,
  allowed: readonly (keyof T)[]
): { clause: string; values: unknown[] } {
  const cols: string[] = [];
  const values: unknown[] = [];
  for (const key of allowed) {
    if (Object.prototype.hasOwnProperty.call(patch, key)) {
      values.push(patch[key]);
      cols.push(`${String(key)} = $${values.length}`);
    }
  }
  return { clause: cols.join(", "), values };
}

// Run several statements on a single connection inside a transaction. Used where
// the old code issued multiple dependent PostgREST calls (e.g. accept-a-share:
// read + dedupe + insert + status update) and we want them atomic.
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback");
    throw err;
  } finally {
    client.release();
  }
}
