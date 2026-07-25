---
name: reference-vm-toolchain
description: CLIs pre-installed on the worker VM. Includes terraform (added 2026-05-30) — workers can fmt/validate/plan locally before pushing.
metadata:
  type: reference
---

## CLIs available on the worker VM (system-wide /usr/local/bin)

- `claude` — Claude Code CLI
- `gh` — GitHub CLI, authenticated via GH_TOKEN
- `gcloud` / `gsutil` — Google Cloud SDK (active SA: claude-vps, has aiplatform.user)
- `vercel` — Vercel CLI, authenticated via VERCEL_TOKEN
- `supabase` — Supabase CLI, authenticated via SUPABASE_ACCESS_TOKEN
- `terraform` — HashiCorp Terraform (added 2026-05-30). For `fmt`, `validate`, `plan` on .tf changes before push. CI runs the real apply.
- `docker` / `docker compose` — rootless docker daemon, per-user
- `node` (20.x), `npm`, `@playwright/test` (globally installed)
- `ripgrep`, `jq`, `tmux`, `htop`, `fail2ban`

## How to apply

When touching infrastructure files, validate locally before pushing:
- `.tf` changes → `terraform fmt -recursive && terraform validate` from the relevant directory
- `package.json` changes → `npm install` and run your test suite
- `docker-compose.yml` changes → `docker compose config` to validate

If you need a CLI that isn't listed here, ask the user before installing — they may want to add it to the VM baseline (`terraform/startup.sh` in the operator repo) so it persists across recreates.
