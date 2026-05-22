#!/usr/bin/env bash
# Start a worker-isolated local Supabase instance.
# Derives a unique port block and Docker project-id from $PWD so parallel
# workers on the same VM never share ports or container names.
set -euo pipefail

REPO_ROOT="$(git rev-parse --show-toplevel)"
CONFIG="$REPO_ROOT/supabase/config.toml"

# Deterministic offset: 0..19, step 10 → 20 possible workers, 10 ports apart.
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

# Patch config.toml in-place with this worker's ports (idempotent via project_id check).
python3 - <<PY
import re, pathlib

cfg = pathlib.Path("")
text = cfg.read_text()

replacements = [
    # project_id — unique per worker so supabase uses separate container names
    (r'(?m)^project_id\s*=\s*"[^"]*"', 'project_id = ""'),
    # [api] port
    (r'(?m)^(port\s*=\s*)54321\b', r'\g<1>'),
    # [db] port and shadow_port
    (r'(?m)^(port\s*=\s*)54322\b', r'\g<1>'),
    (r'(?m)^(shadow_port\s*=\s*)54320\b', r'\g<1>'),
    # [db.pooler] port
    (r'(?m)^(port\s*=\s*)54329\b', r'\g<1>'),
    # [studio] port
    (r'(?m)^(port\s*=\s*)54323\b', r'\g<1>'),
    # [inbucket] port
    (r'(?m)^(port\s*=\s*)54324\b', r'\g<1>'),
    # [analytics] port
    (r'(?m)^(port\s*=\s*)54327\b', r'\g<1>'),
    # edge runtime inspector_port
    (r'(?m)^(inspector_port\s*=\s*)8083\b', r'\g<1>'),
]

for pattern, repl in replacements:
    text = re.sub(pattern, repl, text)

cfg.write_text(text)
print('patched')
PY

# Mark as assume-unchanged so git never shows it dirty or stages it.
git -C "$REPO_ROOT" update-index --assume-unchanged supabase/config.toml 2>/dev/null || true

# Start (or restart) this worker's Supabase stack.
supabase start --workdir "$REPO_ROOT" 2>&1

# Read the running credentials back from supabase status.
STATUS=$(supabase status --workdir "$REPO_ROOT" 2>/dev/null)
ANON_KEY=$(echo "$STATUS" | grep 'anon key' | awk '{print $NF}')
SERVICE_KEY=$(echo "$STATUS" | grep 'service_role key' | awk '{print $NF}')

echo "export SUPABASE_URL=http://localhost:$API_PORT"
echo "export NEXT_PUBLIC_SUPABASE_URL=http://localhost:$API_PORT"
echo "export SUPABASE_ANON_KEY=$ANON_KEY"
echo "export NEXT_PUBLIC_SUPABASE_ANON_KEY=$ANON_KEY"
echo "export SUPABASE_SECRET_KEY=$SERVICE_KEY"
echo "export DATABASE_URL=postgresql://postgres:postgres@localhost:$DB_PORT/postgres"
echo "export SUPABASE_PROJECT_ID=$PROJECT_ID"
echo "# port_offset: $OFFSET  api:$API_PORT  db:$DB_PORT"
