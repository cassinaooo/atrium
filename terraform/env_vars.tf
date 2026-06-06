locals {
  project_id     = vercel_project.reader_app.id
  team_id        = var.vercel_team_id
  prod_preview   = toset(["production", "preview"])
  proxy_url      = "https://reader-app-six-tau.vercel.app/api/auth"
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

# ── Sentry source-map upload (build-time) ─────────────────────────────────────
#
# next.config.ts engages the Sentry build plugin (uploads source maps so
# prod/preview stack traces de-minify) ONLY when SENTRY_CI_AUTH_TOKEN is set. The
# NEXT_PUBLIC_SENTRY_DSN / SENTRY_DSN vars (runtime telemetry) are managed
# separately. To enable source maps:
#   1. Create the Secret Manager secret `SENTRY_CI_AUTH_TOKEN` (a Sentry auth token
#      scoped to project:releases) in project reader-app-496702.
#   2. Replace the org/project SLUGS below — NOT the numeric IDs in the DSN; find
#      them at sentry.io/organizations/<org-slug>/projects/<project-slug>/.
#   3. Uncomment this block and `terraform apply`.
# Left commented so `terraform plan` doesn't fail reading a secret that doesn't
# exist yet (which would redden the Terraform workflow).
#
# data "google_secret_manager_secret_version" "sentry_ci_auth_token" {
#   secret  = "SENTRY_CI_AUTH_TOKEN"
#   project = "reader-app-496702"
# }
#
# resource "vercel_project_environment_variable" "sentry_ci_auth_token" {
#   project_id = local.project_id
#   team_id    = local.team_id
#   key        = "SENTRY_CI_AUTH_TOKEN"
#   value      = data.google_secret_manager_secret_version.sentry_ci_auth_token.secret_data
#   target     = local.prod_preview
#   sensitive  = true
# }
#
# resource "vercel_project_environment_variable" "sentry_org" {
#   project_id = local.project_id
#   team_id    = local.team_id
#   key        = "SENTRY_ORG"
#   value      = "your-sentry-org-slug"
#   target     = local.prod_preview
# }
#
# resource "vercel_project_environment_variable" "sentry_project" {
#   project_id = local.project_id
#   team_id    = local.team_id
#   key        = "SENTRY_PROJECT"
#   value      = "your-sentry-project-slug"
#   target     = local.prod_preview
# }
