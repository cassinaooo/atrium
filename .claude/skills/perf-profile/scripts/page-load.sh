#!/usr/bin/env bash
# Page-load attribution: server SSR/TTFB vs client hydration/CPU, per route, plus an
# SSR-vs-client-render check of the home list. Usage: page-load.sh
set -u
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
. "$DIR/_lib.sh"

build_app || exit 1
start_app || exit 1
seed_one_item
trap kill_app EXIT

node "$DIR/page-load.mjs"

# Is the home list in the SSR'd HTML, or only rendered client-side after the /api fetch?
HTML=$(curl -s -b "test-worker=w0" "${BASE_URL:-http://localhost:3000}/")
echo ""
echo "SSR check (home /): item-card in initial HTML -> $(printf '%s' "$HTML" | grep -oc 'data-testid="item-card"') · skeleton placeholders -> $(printf '%s' "$HTML" | grep -oEc 'skeleton|animate-pulse|aria-busy')"
echo "Read: 0 cards + skeletons present ⇒ the list is client-rendered (SSR ships a shell, the client re-fetches /api and renders) — data-dependent tests then wait on that extra round-trip."
