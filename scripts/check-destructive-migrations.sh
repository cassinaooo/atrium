#!/usr/bin/env bash
# Guard: fail if a NEW/CHANGED migration contains destructive SQL without an explicit
# acknowledgement.
#
# WHY: production deploys roll back the APP (vercel), never the DB — Supabase migrations
# are forward-only and DROP/DELETE are irreversible. That's only safe if migrations are
# backward-compatible (expand/contract): ship additive changes WITH the code, and defer
# destructive changes (drop/rename/type-change/delete) to a LATER migration after the new
# code is proven in prod. A destructive change shipped alongside code makes an app-only
# rollback unsafe (old code breaks against the new schema, and data may be gone).
#
# OVERRIDE: if a destructive change is intentional and decoupled from a code rollback,
# add a comment anywhere in the migration file:
#   -- destructive-ok: <reason>
set -euo pipefail

BASE="${BASE_REF:-origin/main}"
MIGRATIONS_DIR="supabase/migrations"

# Files to check: explicit args (for local testing), else added/modified migrations vs BASE.
if [ "$#" -gt 0 ]; then
  files=("$@")
else
  mapfile -t files < <(git diff --name-only --diff-filter=AM "${BASE}...HEAD" -- "$MIGRATIONS_DIR" 2>/dev/null || true)
fi

# Destructive SQL (matched on comment-stripped content, case-insensitive).
patterns=(
  '\bdrop[[:space:]]+(table|view|materialized[[:space:]]+view|type|index|column|constraint|schema|function|trigger)\b'
  '\bdelete[[:space:]]+from\b'
  '\btruncate\b'
  '\brename\b'
  '\balter[[:space:]]+column[[:space:]]+[a-z0-9_"]+[[:space:]]+(set[[:space:]]+data[[:space:]]+)?type\b'
)

violations=0
checked=0
for f in "${files[@]}"; do
  [ -n "$f" ] || continue
  [ -f "$f" ] || continue
  checked=$((checked + 1))
  if grep -qiE '^[[:space:]]*--[[:space:]]*destructive-ok' "$f"; then
    echo "ok (acknowledged): $f"
    continue
  fi
  stripped="$(sed -E 's/--.*$//' "$f")" # drop SQL comments so prose can't false-positive
  hits=""
  for p in "${patterns[@]}"; do
    m="$(printf '%s\n' "$stripped" | grep -inE "$p" || true)"
    [ -n "$m" ] && hits+="$m"$'\n'
  done
  if [ -n "$hits" ]; then
    echo "::error file=$f::Destructive SQL without a '-- destructive-ok:' acknowledgement"
    echo "  ✗ $f"
    printf '%s' "$hits" | sed 's/^/      /'
    violations=$((violations + 1))
  else
    echo "ok: $f"
  fi
done

if [ "$violations" -gt 0 ]; then
  cat <<'MSG'

✗ Destructive migration(s) detected.
Prod rolls back the APP, not the DB, so migrations must be backward-compatible: ship
additive changes with code; defer drops/renames/type-changes/deletes to a LATER migration
once the new code is proven. If this change is intentional and safe, acknowledge it with a
comment in the migration file:
  -- destructive-ok: <reason>
MSG
  exit 1
fi
echo "✓ No unacknowledged destructive migrations (${checked} file(s) checked)."
