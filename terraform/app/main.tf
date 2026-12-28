# ── Atrium App Stack (CI-applied) ────────────────────────────────────────────
# Manages Vercel projects & environment variables, optional Cloudflare DNS,
# and the optional Cloud Run forced-alignment service.
#
# Usage:
#   cp backend.hcl.example backend.hcl
#   cp terraform.tfvars.example terraform.tfvars
#   terraform init -backend-config=backend.hcl
#   terraform plan

terraform {
  required_version = ">= 1.5"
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

  # Remote state bucket supplied via -backend-config=backend.hcl (or CLI flag in CI).
  backend "gcs" {}
}

provider "vercel" {
  api_token = var.vercel_api_token
  team      = var.vercel_team_id
}

provider "google" {
  project = var.gcp_project_id
}

provider "cloudflare" {
  # Provider v5 validates token format even when enable_cloudflare_dns = false.
  api_token = var.cloudflare_api_token != "" ? var.cloudflare_api_token : "0000000000000000000000000000000000000000"
}

# ── Secret Manager Data Sources (gated on feature flags) ─────────────────────

data "google_secret_manager_secret_version" "google_app_credentials_json" {
  count   = var.enable_vertex_tts ? 1 : 0
  secret  = "GOOGLE_APPLICATION_CREDENTIALS_JSON"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "sentry_dsn" {
  count   = var.enable_sentry ? 1 : 0
  secret  = "SENTRY_DSN"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "sentry_ci_auth_token" {
  count   = var.enable_sentry ? 1 : 0
  secret  = "SENTRY_CI_AUTH_TOKEN"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "sentry_org" {
  count   = var.enable_sentry ? 1 : 0
  secret  = "SENTRY_ORG"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "sentry_project" {
  count   = var.enable_sentry ? 1 : 0
  secret  = "SENTRY_PROJECT"
  project = var.gcp_project_id
}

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

data "google_secret_manager_secret_version" "database_url" {
  count   = var.enable_direct_pg ? 1 : 0
  secret  = "DATABASE_URL"
  project = var.gcp_project_id
}

data "google_secret_manager_secret_version" "mcp_auth_secret" {
  count   = var.enable_mcp ? 1 : 0
  secret  = "MCP_AUTH_SECRET"
  project = var.gcp_project_id
}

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

# ── Vercel App Project ───────────────────────────────────────────────────────

resource "vercel_project" "reader_app" {
  name      = var.vercel_project_name
  team_id   = var.vercel_team_id
  framework = "nextjs"

  # Skip Vercel's automatic preview git-builds when CI drives previews via
  # preview-deploy.yml (`vercel deploy --prebuilt`). Production builds run normally.
  ignore_command = var.ci_managed_previews ? "if [ \"$VERCEL_ENV\" = preview ]; then exit 0; else exit 1; fi" : null

  git_repository = {
    type              = "github"
    repo              = var.github_repo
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
    ignore_changes = [
      protection_bypass_for_automation_secret,
      protection_bypass_for_automation,
    ]
  }
}
