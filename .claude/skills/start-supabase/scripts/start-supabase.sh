#!/usr/bin/env bash
# Start a worker-isolated local Supabase instance.
# Derives a unique port block and Docker project-id from $PWD so parallel
# workers on the same VM never share ports or container names.
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
CONFIG="$REPO_ROOT/supabase/config.toml"

# Deterministic offset: 0..190, step 10 → 20 possible workers, 10 ports apart.
OFFSET=$(python3 -c "
import hashlib, os
h = int(hashlib.md5(os.getcwd().encode()).hexdigest(), 16)
print((h % 20) * 10)
")

PROJECT_ID="reader-$(python3 -c "
import hashlib, os
print(hashlib.md5(os.getcwd().encode()).hexdigest()[:8])
")"

API_PORT=$((54321 + OFFSET))
DB_PORT=$((54322 + OFFSET))
SHADOW_PORT=$((54320 + OFFSET))
POOLER_PORT=$((54329 + OFFSET))
STUDIO_PORT=$((54323 + OFFSET))
INBUCKET_PORT=$((54324 + OFFSET))
ANALYTICS_PORT=$((54327 + OFFSET))
INSPECTOR_PORT=$((8083 + OFFSET))

# Patch config.toml in-place with this worker's project-id + port block. Values
# are passed via the environment (not bash-interpolated into the source) so quoting
# can't corrupt the regex replacements.
CONFIG="$CONFIG" PROJECT_ID="$PROJECT_ID" API_PORT="$API_PORT" DB_PORT="$DB_PORT" \
SHADOW_PORT="$SHADOW_PORT" POOLER_PORT="$POOLER_PORT" STUDIO_PORT="$STUDIO_PORT" \
INBUCKET_PORT="$INBUCKET_PORT" ANALYTICS_PORT="$ANALYTICS_PORT" INSPECTOR_PORT="$INSPECTOR_PORT" \
python3 - <<'PY'
import os, re, pathlib

cfg = pathlib.Path(os.environ["CONFIG"])
text = cfg.read_text()

E = os.environ
replacements = [
    # project_id — unique per worker so supabase uses separate container names
    (r'(?m)^project_id\s*=\s*"[^"]*"',      'project_id = "%s"' % E["PROJECT_ID"]),
    # [api] port
    (r'(?m)^(port\s*=\s*)54321\b',          r'\g<1>%s' % E["API_PORT"]),
    # [db] port and shadow_port
    (r'(?m)^(port\s*=\s*)54322\b',          r'\g<1>%s' % E["DB_PORT"]),
    (r'(?m)^(shadow_port\s*=\s*)54320\b',   r'\g<1>%s' % E["SHADOW_PORT"]),
    # [db.pooler] port
    (r'(?m)^(port\s*=\s*)54329\b',          r'\g<1>%s' % E["POOLER_PORT"]),
    # [studio] port
    (r'(?m)^(port\s*=\s*)54323\b',          r'\g<1>%s' % E["STUDIO_PORT"]),
    # [inbucket] port
    (r'(?m)^(port\s*=\s*)54324\b',          r'\g<1>%s' % E["INBUCKET_PORT"]),
    # [analytics] port
    (r'(?m)^(port\s*=\s*)54327\b',          r'\g<1>%s' % E["ANALYTICS_PORT"]),
    # [edge_runtime] inspector_port
    (r'(?m)^(inspector_port\s*=\s*)8083\b', r'\g<1>%s' % E["INSPECTOR_PORT"]),
]

for pattern, repl in replacements:
    text = re.sub(pattern, repl, text)

cfg.write_text(text)
print("patched", cfg)
PY

# Mark as assume-unchanged so git never shows it dirty or stages it.
git -C "$REPO_ROOT" update-index --assume-unchanged supabase/config.toml 2>/dev/null || true

# Start (or restart) this worker's Supabase stack.
supabase start --workdir "$REPO_ROOT" 2>&1

# Read the running credentials back (machine-readable). This app uses the NEW key
# format (publishable / secret), not the legacy anon / service_role JWTs.
eval "$(supabase status --workdir "$REPO_ROOT" -o env 2>/dev/null | sed 's/^/SB_/')"

# Write the env files the app (.env.local → next dev) and the test runner
# (.env.test → Playwright UI fixtures + api tests) actually read, so a fresh
# clone is turnkey. Without .env.test the UI fixtures fall back to the default
# :54321 — which an isolated stack never uses — and every DB test dies with
# "TypeError: fetch failed". MERGE, don't overwrite: we touch only the Supabase
# keys and preserve any other lines (Google OAuth, Vertex creds, Sentry DSN,
# AUTH_SECRET, …) the user already has. Both files are gitignored.
REPO_ROOT="$REPO_ROOT" SB_API_URL="$SB_API_URL" SB_PUBLISHABLE_KEY="$SB_PUBLISHABLE_KEY" \
SB_SECRET_KEY="$SB_SECRET_KEY" SB_ANON_KEY="$SB_ANON_KEY" SB_DB_URL="$SB_DB_URL" \
PROJECT_ID="$PROJECT_ID" python3 - <<'PY'
import os, pathlib

E = os.environ
managed = {
    "SUPABASE_URL": E["SB_API_URL"],
    "NEXT_PUBLIC_SUPABASE_URL": E["SB_API_URL"],
    "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY": E["SB_PUBLISHABLE_KEY"],
    "SUPABASE_SECRET_KEY": E["SB_SECRET_KEY"],
    "SUPABASE_ANON_KEY": E["SB_ANON_KEY"],
    "DATABASE_URL": E["SB_DB_URL"],
    "SUPABASE_PROJECT_ID": E["PROJECT_ID"],
}

def merge(path):
    p = pathlib.Path(path)
    lines = p.read_text().splitlines() if p.exists() else []
    out, seen = [], set()
    for ln in lines:
        stripped = ln.lstrip()
        key = ln.split("=", 1)[0].strip() if ("=" in ln and not stripped.startswith("#")) else None
        if key in managed:
            out.append("%s=%s" % (key, managed[key]))
            seen.add(key)
        else:
            out.append(ln)
    for k, v in managed.items():
        if k not in seen:
            out.append("%s=%s" % (k, v))
    p.write_text("\n".join(out) + "\n")
    print("wrote", p)

root = pathlib.Path(E["REPO_ROOT"])
merge(root / ".env.local")
merge(root / ".env.test")
PY

echo "export SUPABASE_URL=${SB_API_URL}"
echo "export NEXT_PUBLIC_SUPABASE_URL=${SB_API_URL}"
echo "export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${SB_PUBLISHABLE_KEY}"
echo "export SUPABASE_SECRET_KEY=${SB_SECRET_KEY}"
echo "export SUPABASE_ANON_KEY=${SB_ANON_KEY}"
echo "export DATABASE_URL=${SB_DB_URL}"
echo "export SUPABASE_PROJECT_ID=${PROJECT_ID}"
echo "# port_offset:${OFFSET} api:${API_PORT} db:${DB_PORT} project:${PROJECT_ID}"
