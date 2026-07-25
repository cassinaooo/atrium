---
name: feedback-shared-supabase
description: Local Supabase for tests — isolated per-worker stacks now work (lean stack + fixed /start-supabase); the shared-54321 pitfalls only apply if you opt into sharing.
metadata:
  node_type: memory
  type: feedback
  originSessionId: c057d55a-bb93-457a-8791-e93954dcc255
---

**Use an ISOLATED per-worker Supabase stack — it works now.** As of PRs #64
(repaired `/start-supabase`) + #69 (lean stack), `/start-supabase` gives each
worker clone its own port block + Docker project-id (derived from `$PWD`), and
`config.toml` boots only db+kong+rest+auth+storage (realtime/studio/inbucket/
edge/analytics disabled) — so the old Logflare/analytics healthcheck flake is
gone and the VM can run a couple of LEAN stacks without contention. AGENTS.md
documents this ("isolated stack" + the "two *full* stacks won't fit, go lean"
caveat). Prefer this over the shared instance so you never race another agent's
data.

**If you DO share the default `127.0.0.1:54321` instance** (older clones, or you
skip `/start-supabase`), all `reader-*` clones share it AND the same `test-user`
(google_id) → cross-project interference. Mitigations that still apply regardless:
1. `page.waitForResponse(url => url.includes('/api/...'))` not a fixed
   `waitForTimeout` — Next lazy-compiles routes on first hit (3–5s).
2. Reseed in `beforeEach` (or right before the test) — another clone's run can
   delete/replace rows you seeded.
3. Confirm the dev server you hit is THIS project's (run your own on a unique
   port + `BASE_URL=...` so Playwright skips its own `:3000` webServer).

**Re-verified 2026-06-08:** ran the skill end-to-end on a fresh clone —
`start-supabase.sh` patched `config.toml`, brought up an isolated stack
(`reader-fc4850f7`, port offset 70: api:54391/db:54392), all containers
healthy, and printed the export block. No `IsADirectoryError`. The old
"skill broken" memory described a heredoc bug that PR #64 (`524f73c`) already
fixed — `cfg = pathlib.Path(os.environ["CONFIG"])`, values passed via env —
so that stale note was deleted.

**Within a single suite run (PR #78), cross-test interference is also solved by
per-worker DB users** — converted specs no longer delete-all/reseed `test-user`;
they take the `uid` fixture (own user, clean slate). See [[project-playwright-parallel]].
The delete-all/reseed mitigations above still apply to the cross-CLONE concern
(sibling agent clones sharing one stack) and to any not-yet-converted read-only spec.

Relates to [[project-first-run-setup]], [[project-ux-sweep]], [[project-playwright-parallel]].
