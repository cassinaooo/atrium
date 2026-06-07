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

echo "export SUPABASE_URL=${SB_API_URL}"
echo "export NEXT_PUBLIC_SUPABASE_URL=${SB_API_URL}"
echo "export NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${SB_PUBLISHABLE_KEY}"
echo "export SUPABASE_SECRET_KEY=${SB_SECRET_KEY}"
echo "export SUPABASE_ANON_KEY=${SB_ANON_KEY}"
echo "export DATABASE_URL=${SB_DB_URL}"
echo "export SUPABASE_PROJECT_ID=${PROJECT_ID}"
echo "# port_offset:${OFFSET} api:${API_PORT} db:${DB_PORT} project:${PROJECT_ID}"
