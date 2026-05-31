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

# Service-account JSON key for the snippet TTS feature (Vertex AI Gemini TTS).
# Secret Manager is the source of truth; the value is wired into a Vercel env
# var in env_vars.tf. The "latest" secret version is used by default.
data "google_secret_manager_secret_version" "google_app_credentials_json" {
  secret  = "GOOGLE_APPLICATION_CREDENTIALS_JSON"
  project = var.gcp_project_id
}

# Import existing project: terraform import vercel_project.reader_app team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek
resource "vercel_project" "reader_app" {
  name      = "reader-app"
  team_id   = var.vercel_team_id
  framework = "nextjs"

  # ignore_command omitted = "Automatic" in the Vercel UI.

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
    # Vercel auto-generates this secret; managing it via Terraform would rotate it.
    ignore_changes = [protection_bypass_for_automation_secret]
  }
}
