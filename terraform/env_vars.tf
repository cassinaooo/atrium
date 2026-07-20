locals {
  project_id   = vercel_project.reader_app.id
  team_id      = var.vercel_team_id
  prod_preview = toset(["production", "preview"])
  # OAuth redirect proxy (NextAuth AUTH_REDIRECT_PROXY_URL). Google builds the
  # redirect_uri from this and renders its registrable domain as "to continue to
  # <X>" on the account-chooser / consent screen. Point it at the OWNED brand
  # domain so users see `atriumreader.com`, NOT the throwaway *.vercel.app deploy
  # domain that used to leak into the sign-in UI ("to continue to <deploy>"). The
  # next.config.ts `/api/:path*` 308 bridge routes the callback on the apex into
  # /app/api/auth/*, so this host is fully serviceable.
  #
  # ⚠ COUPLED with the Google Cloud Console: this exact URI + `/callback/google`
  # (https://atriumreader.com/api/auth/callback/google) MUST be registered as an
  # Authorized redirect URI on the OAuth client BEFORE this value deploys, or
  # every sign-in fails with redirect_uri_mismatch. See docs/oauth-branding.md.
  proxy_url = "https://atriumreader.com/api/auth"
}

# ── Shared secrets (production + preview) ────────────────────────────────────

# Import: terraform import vercel_project_environment_variable.auth_secret team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/a6C6bzp7EuYB8UDm
resource "vercel_project_environment_variable" "auth_secret" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_SECRET"
  value      = var.auth_secret
  target     = local.prod_preview
  sensitive  = true
}

# Import: terraform import vercel_project_environment_variable.auth_google_id team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/filG9034S5Yvm31w
resource "vercel_project_environment_variable" "auth_google_id" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_GOOGLE_ID"
  value      = var.auth_google_id
  target     = local.prod_preview
  sensitive  = true
}

# Import: terraform import vercel_project_environment_variable.auth_google_secret team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/tQAcF3ZrxtHbJiQA
resource "vercel_project_environment_variable" "auth_google_secret" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_GOOGLE_SECRET"
  value      = var.auth_google_secret
  target     = local.prod_preview
  sensitive  = true
}

# Import: terraform import vercel_project_environment_variable.supabase_url team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/MBNy3sm9wzcivnGJ
resource "vercel_project_environment_variable" "supabase_url" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SUPABASE_URL"
  value      = var.supabase_url
  target     = local.prod_preview
  sensitive  = true
}

# Import: terraform import vercel_project_environment_variable.supabase_publishable_key team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/vJ7WUP3ZYL3hgTIT
resource "vercel_project_environment_variable" "supabase_publishable_key" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
  value      = var.supabase_publishable_key
  target     = local.prod_preview
  sensitive  = true
}

# Import: terraform import vercel_project_environment_variable.supabase_secret_key team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/vTfmsQB4FD7VAgug
resource "vercel_project_environment_variable" "supabase_secret_key" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SUPABASE_SECRET_KEY"
  value      = var.supabase_secret_key
  target     = local.prod_preview
  sensitive  = true
}

# Snippet TTS service-account key, sourced from Secret Manager (NOT a tfvar —
# Secret Manager is the source of truth). Consumed by src/lib/tts.ts.
resource "vercel_project_environment_variable" "google_app_credentials_json" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "GOOGLE_APPLICATION_CREDENTIALS_JSON"
  value      = data.google_secret_manager_secret_version.google_app_credentials_json.secret_data
  target     = local.prod_preview
  sensitive  = true
}

# Direct-Postgres connection string (feature/direct-pg), sourced from Secret
# Manager. The Supabase Supavisor transaction-pooler URL consumed by
# src/lib/pg.ts. Gated by var.enable_direct_pg so `plan` stays green until the
# DATABASE_URL secret is created (operator bootstrap — see variables.tf).
resource "vercel_project_environment_variable" "database_url" {
  count      = var.enable_direct_pg ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DATABASE_URL"
  value      = data.google_secret_manager_secret_version.database_url[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── Auth redirect proxy (production + preview, separate Vercel records) ───────

# Import: terraform import vercel_project_environment_variable.auth_redirect_proxy_url_prod team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/n3cAA06TWIM9p7wO
resource "vercel_project_environment_variable" "auth_redirect_proxy_url_prod" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_REDIRECT_PROXY_URL"
  value      = local.proxy_url
  target     = toset(["production"])
}

# Import: terraform import vercel_project_environment_variable.auth_redirect_proxy_url_preview team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/dYV5lkqxxaUrsTnO
resource "vercel_project_environment_variable" "auth_redirect_proxy_url_preview" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_REDIRECT_PROXY_URL"
  value      = local.proxy_url
  target     = toset(["preview"])
}

# ── Preview-only ──────────────────────────────────────────────────────────────

# Import: terraform import vercel_project_environment_variable.disable_auth team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek/O6XU0OWtnMuUwC0M
resource "vercel_project_environment_variable" "disable_auth" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DISABLE_AUTH"
  value      = "true"
  target     = toset(["preview"])
}

# Real-auth preview override: a BRANCH-SCOPED record beats the project-wide
# preview value above, so exactly one branch's preview runs real Google OAuth
# (via AUTH_REDIRECT_PROXY_URL — already preview-targeted). Gated on
# var.real_auth_preview_branch; note src/auth.ts checks `=== "true"`, so any
# other value (here "false") disables the stub. Flipping the var re-scopes the
# override without touching the default stubbed previews. Requires a REDEPLOY
# of the branch's preview to take effect (env is read at build+runtime).
resource "vercel_project_environment_variable" "disable_auth_real_branch" {
  count      = var.real_auth_preview_branch != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DISABLE_AUTH"
  value      = "false"
  target     = toset(["preview"])
  git_branch = var.real_auth_preview_branch
}

# ── Sentry (client instrumentation) ───────────────────────────────────────────
# All values sourced from Secret Manager (source of truth), same pattern as
# GOOGLE_APPLICATION_CREDENTIALS_JSON above. Data sources are in main.tf.

# DSN → two Vercel vars with the SAME value: the client one (NEXT_PUBLIC_, inlined
# into the browser bundle) and the server one (Next.js runtime / onRequestError).
resource "vercel_project_environment_variable" "next_public_sentry_dsn" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SENTRY_DSN"
  value      = data.google_secret_manager_secret_version.sentry_dsn.secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_dsn" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_DSN"
  value      = data.google_secret_manager_secret_version.sentry_dsn.secret_data
  target     = local.prod_preview
  sensitive  = true
}

# Build-time source-map upload token. SM secret `SENTRY_CI_AUTH_TOKEN` → Vercel
# env var of the same name (next.config.ts reads it and passes it to the Sentry
# build plugin explicitly). Only engages the plugin when present, so prod+preview
# get de-minified stack traces.
resource "vercel_project_environment_variable" "sentry_ci_auth_token" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_CI_AUTH_TOKEN"
  value      = data.google_secret_manager_secret_version.sentry_ci_auth_token.secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_org" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_ORG"
  value      = data.google_secret_manager_secret_version.sentry_org.secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_project" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_PROJECT"
  value      = data.google_secret_manager_secret_version.sentry_project.secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── Web Push (VAPID) — incoming-share notifications ───────────────────────────
# All sourced from Secret Manager (source of truth), same pattern as Sentry/TTS.
# Data sources are in main.tf. Consumed at runtime by src/lib/push.ts (send) and
# src/app/api/push/vapid (public key served to the client registrar).

# Gated on var.enable_push (default off) — see variables.tf. Until the SM secrets
# exist + the flag flips, these aren't created and the app no-ops push.
resource "vercel_project_environment_variable" "vapid_public_key" {
  count      = var.enable_push ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "VAPID_PUBLIC_KEY"
  value      = data.google_secret_manager_secret_version.vapid_public_key[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "vapid_private_key" {
  count      = var.enable_push ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "VAPID_PRIVATE_KEY"
  value      = data.google_secret_manager_secret_version.vapid_private_key[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "vapid_subject" {
  count      = var.enable_push ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "VAPID_SUBJECT"
  value      = data.google_secret_manager_secret_version.vapid_subject[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── MCP connector (feature/mcp-connector) ─────────────────────────────────────
# MCP_AUTH_SECRET signs the MCP OAuth consent state — required at runtime for the
# connector to work (sourced from Secret Manager, source of truth; data source in
# main.tf). MCP_ISSUER_URL is the public origin MCP clients connect to; it's NOT
# secret, so it's a plain pinned value. Pinned prod-only to the custom domain —
# preview deployments correctly default to their own per-deploy Vercel URL.
resource "vercel_project_environment_variable" "mcp_auth_secret" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "MCP_AUTH_SECRET"
  value      = data.google_secret_manager_secret_version.mcp_auth_secret.secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "mcp_issuer_url" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "MCP_ISSUER_URL"
  value      = "https://atriumreader.com"
  target     = toset(["production"])
}

# ── PostHog (product analytics) ───────────────────────────────────────────────
# PUBLIC per-env project tokens (phc_…) → NEXT_PUBLIC_POSTHOG_KEY, one PostHog
# project per environment (prod token on production, preview token on preview).
# Values are PUBLIC capture keys, so they're plain tfvars (not Secret Manager) and
# NOT `sensitive`. Each is count-gated on a non-empty token so `terraform plan`
# stays green until the operator supplies the tokens (mirrors var.enable_push).
# The token by-env is chosen by WHICH value is injected per target — no code branch.
resource "vercel_project_environment_variable" "posthog_key_prod" {
  count      = var.posthog_project_token_prod != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_POSTHOG_KEY"
  value      = var.posthog_project_token_prod
  target     = toset(["production"])
}

resource "vercel_project_environment_variable" "posthog_key_preview" {
  count      = var.posthog_project_token_preview != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_POSTHOG_KEY"
  value      = var.posthog_project_token_preview
  target     = toset(["preview"])
}

# Host is the same for both environments (US Cloud). Created only when at least one
# project token is configured, so plan stays green in a token-less bootstrap.
resource "vercel_project_environment_variable" "posthog_host" {
  count      = (var.posthog_project_token_prod != "" || var.posthog_project_token_preview != "") ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_POSTHOG_HOST"
  value      = var.posthog_host
  target     = local.prod_preview
}

# ── Stripe billing (production=live keys, preview=sandbox keys) ──────────────
# Same "value chosen by target" pattern as PostHog: two records per key — one for
# production (live), one for preview (sandbox) — so no code branch picks the mode;
# the app just reads STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET /
# NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY. All gated on var.enable_stripe (default off →
# plan stays green until the operator bootstrap is done; see variables.tf).
#
# NOTE: the sandbox target is `preview` ONLY — Vercel REJECTS a `sensitive` env var
# whose target includes `development` (BAD_REQUEST), and STRIPE_SECRET_KEY /
# STRIPE_WEBHOOK_SECRET are sensitive. `development` (Vercel's `vercel dev` env) is
# unused here anyway — local dev reads .env.local — so preview-only is correct.
locals {
  sandbox_targets = toset(["preview"])
}

resource "vercel_project_environment_variable" "stripe_secret_key_prod" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_SECRET_KEY"
  value      = data.google_secret_manager_secret_version.stripe_prod_secret_key[0].secret_data
  target     = toset(["production"])
  sensitive  = true
}
resource "vercel_project_environment_variable" "stripe_secret_key_sandbox" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_SECRET_KEY"
  value      = data.google_secret_manager_secret_version.stripe_sandbox_secret_key[0].secret_data
  target     = local.sandbox_targets
  sensitive  = true
}

resource "vercel_project_environment_variable" "stripe_webhook_secret_prod" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_WEBHOOK_SECRET"
  value      = data.google_secret_manager_secret_version.stripe_prod_webhook_secret[0].secret_data
  target     = toset(["production"])
  sensitive  = true
}
resource "vercel_project_environment_variable" "stripe_webhook_secret_sandbox" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_WEBHOOK_SECRET"
  value      = data.google_secret_manager_secret_version.stripe_sandbox_webhook_secret[0].secret_data
  target     = local.sandbox_targets
  sensitive  = true
}

# Publishable key is PUBLIC (safe to inline into the client bundle), so NEXT_PUBLIC_
# + not marked sensitive — mirrors the public PostHog token.
resource "vercel_project_environment_variable" "stripe_publishable_key_prod" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"
  value      = data.google_secret_manager_secret_version.stripe_prod_publishable_key[0].secret_data
  target     = toset(["production"])
}
resource "vercel_project_environment_variable" "stripe_publishable_key_sandbox" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"
  value      = data.google_secret_manager_secret_version.stripe_sandbox_publishable_key[0].secret_data
  target     = local.sandbox_targets
}
