terraform {
  required_providers {
    vercel = {
      source  = "vercel/vercel"
      version = "~> 2.0"
    }
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.0"
    }
  }

  backend "gcs" {
    bucket = "reader-app-496702-app-tfstate"
    prefix = "terraform/state"
  }
}

provider "vercel" {
  api_token = var.vercel_api_token
  team      = var.vercel_team_id
}

# Authenticates via Application Default Credentials — the terraform CI service
# account already holds narrow `secretAccessor` on the TTS secret below.
provider "google" {
  project = var.gcp_project_id
}

# DNS for the production custom domain (atriumreader.com). Token is a scoped
# Zone:DNS:Edit credential supplied via TF_VAR_cloudflare_api_token (GH secret
# CLOUDFLARE_OPERATOR_TOKEN). Records are in domains.tf, run DNS-only.
provider "cloudflare" {
  api_token = var.cloudflare_api_token
}

# Service-account JSON key for the snippet TTS feature (Vertex AI Gemini TTS).
# Secret Manager is the source of truth; the value is wired into a Vercel env
# var in env_vars.tf. The "latest" secret version is used by default.
data "google_secret_manager_secret_version" "google_app_credentials_json" {
  secret  = "GOOGLE_APPLICATION_CREDENTIALS_JSON"
  project = var.gcp_project_id
}

# Sentry (client instrumentation). Secret Manager is the source of truth; values
# are wired into Vercel env vars in env_vars.tf. "latest" version used by default.
data "google_secret_manager_secret_version" "sentry_dsn" {
  secret  = "SENTRY_DSN"
  project = var.gcp_project_id
}

# Build-time token for source-map upload / releases. The SM secret name carries
# `_CI_` to mark it the CI/build token (distinct from the runtime DSN); it's
# surfaced to the build as the SENTRY_CI_AUTH_TOKEN Vercel env var (next.config.ts
# passes it to the Sentry plugin explicitly, so the non-default name is fine).
data "google_secret_manager_secret_version" "sentry_ci_auth_token" {
  secret  = "SENTRY_CI_AUTH_TOKEN"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "sentry_org" {
  secret  = "SENTRY_ORG"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "sentry_project" {
  secret  = "SENTRY_PROJECT"
  project = var.gcp_project_id
}

# Web Push (VAPID) keys for incoming-share notifications. Secret Manager is the
# source of truth; values are wired into Vercel env vars in env_vars.tf. The
# public key is also public-by-design (served via /api/push/vapid), but we keep
# all three together in SM for one rotation surface. "latest" version by default.
# NOTE: create these SM secrets once (the keypair from `npx web-push
# generate-vapid-keys`): VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT, then
# flip var.enable_push. Gated by `count` so `plan` doesn't try to read secrets
# that don't exist yet (which would fail the Terraform check).
data "google_secret_manager_secret_version" "vapid_public_key" {
  count   = var.enable_push ? 1 : 0
  secret  = "VAPID_PUBLIC_KEY"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "vapid_private_key" {
  count   = var.enable_push ? 1 : 0
  secret  = "VAPID_PRIVATE_KEY"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "vapid_subject" {
  count   = var.enable_push ? 1 : 0
  secret  = "VAPID_SUBJECT"
  project = var.gcp_project_id
}

# Direct-Postgres connection string (feature/direct-pg). The Supabase Supavisor
# transaction pooler URL — Secret Manager is the source of truth; it's wired into
# the DATABASE_URL Vercel env var in env_vars.tf. Gated by `count` so `plan`
# doesn't read a secret that doesn't exist yet. See var.enable_direct_pg.
data "google_secret_manager_secret_version" "database_url" {
  count   = var.enable_direct_pg ? 1 : 0
  secret  = "DATABASE_URL"
  project = var.gcp_project_id
}

# MCP connector OAuth signing secret (feature/mcp-connector). Signs the OAuth
# consent state — REQUIRED at runtime in production for the connector to work
# (the app/Settings still build & render without it; the MCP OAuth routes
# lazy-import). Secret Manager is the source of truth; wired into the
# MCP_AUTH_SECRET Vercel env var in env_vars.tf. Ungated: the secret already
# exists (operator-created), so "latest" reads fine and plan stays green.
data "google_secret_manager_secret_version" "mcp_auth_secret" {
  secret  = "MCP_AUTH_SECRET"
  project = var.gcp_project_id
}

# Stripe billing (feature/payments). The four keys already live in Secret Manager
# (STRIPE_PROD_* live keys, STRIPE_SANDBOX_* test keys) and the terraform CI SA has
# secretAccessor. The webhook signing secrets are OPERATOR-created when the Stripe
# webhook endpoints are set up (one per mode) — see docs/customer-journey.md. All
# gated by `count` on var.enable_stripe so `plan` stays green until the flag flips
# (mirrors var.enable_push). prod → production Vercel env; sandbox → preview/dev.
data "google_secret_manager_secret_version" "stripe_prod_secret_key" {
  count   = var.enable_stripe ? 1 : 0
  secret  = "STRIPE_PROD_SECRET_KEY"
  project = var.gcp_project_id
}
data "google_secret_manager_secret_version" "stripe_prod_publishable_key" {
  count   = var.enable_stripe ? 1 : 0
  secret  = "STRIPE_PROD_PUBLISHABLE_KEY"
  project = var.gcp_project_id
}
data "google_secret_manager_secret_version" "stripe_sandbox_secret_key" {
  count   = var.enable_stripe ? 1 : 0
  secret  = "STRIPE_SANDBOX_SECRET_KEY"
  project = var.gcp_project_id
}
data "google_secret_manager_secret_version" "stripe_sandbox_publishable_key" {
  count   = var.enable_stripe ? 1 : 0
  secret  = "STRIPE_SANDBOX_PUBLISHABLE_KEY"
  project = var.gcp_project_id
}
# Webhook signing secrets — created by the operator alongside the Stripe webhook
# endpoints (distinct per mode). Flipping enable_stripe requires these to exist.
data "google_secret_manager_secret_version" "stripe_prod_webhook_secret" {
  count   = var.enable_stripe ? 1 : 0
  secret  = "STRIPE_PROD_WEBHOOK_SECRET"
  project = var.gcp_project_id
}
data "google_secret_manager_secret_version" "stripe_sandbox_webhook_secret" {
  count   = var.enable_stripe ? 1 : 0
  secret  = "STRIPE_SANDBOX_WEBHOOK_SECRET"
  project = var.gcp_project_id
}

# Import existing project: terraform import vercel_project.reader_app team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek
resource "vercel_project" "reader_app" {
  name      = "reader-app"
  team_id   = var.vercel_team_id
  framework = "nextjs"

  # Disable Vercel's own PREVIEW git-builds — the Preview deploy GHA (preview-deploy.yml)
  # is the sole preview deployer (it injects the git-lineage-resolved ALIGNER_URL per
  # deployment). The GHA uses `vercel deploy --prebuilt`, which uploads already-built
  # output and BYPASSES this command, so only Vercel's own remote git-builds are gated.
  # Production is untouched: release.yml's `vercel deploy --prod` is a remote build with
  # VERCEL_ENV=production → exit 1 = build. (ignore_command: exit 0 = skip this build.)
  ignore_command = "if [ \"$VERCEL_ENV\" = preview ]; then exit 0; else exit 1; fi"

  git_repository = {
    type              = "github"
    repo              = "cassinaooo/reader-app"
    production_branch = "main"
  }

  vercel_authentication = {
    deployment_type = "standard_protection"
  }

  oidc_token_config = {
    enabled     = true
    issuer_mode = "team"
  }

  lifecycle {
    # Both Protection-Bypass-for-Automation fields are managed out-of-band by
    # Vercel/CI, not by this config: the *_secret is auto-generated (managing it
    # would rotate it), and the boolean toggle gets enabled when the automation
    # bypass is set up for preview-deploy.yml. Terraform sees the live `true` as
    # drift and tries to unset it (→ null), which Vercel's API rejects
    # ("unexpected error setting Protection") and fails the auto-apply. Ignore both.
    ignore_changes = [
      protection_bypass_for_automation_secret,
      protection_bypass_for_automation,
    ]
  }
}
