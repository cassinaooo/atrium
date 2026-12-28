# ── Atrium GCP Bootstrap Stack (owner-applied) ───────────────────────────────
# Run once by a project owner with elevated GCP IAM credentials (and whenever
# Secret Manager grants or runtime SAs change). Separated from `terraform/app/`
# so the CI service account (`terraform@`) never holds project-level IAM admin.
#
# Usage:
#   cp backend.hcl.example backend.hcl
#   cp terraform.tfvars.example terraform.tfvars
#   terraform init -backend-config=backend.hcl
#   terraform apply

terraform {
  required_version = ">= 1.5"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }

  # Remote state bucket supplied via -backend-config=backend.hcl.
  backend "gcs" {}
}

provider "google" {
  project = var.gcp_project_id
  region  = var.region
}

# ── Required GCP APIs ────────────────────────────────────────────────────────

resource "google_project_service" "aiplatform" {
  service            = "aiplatform.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "secretmanager" {
  service            = "secretmanager.googleapis.com"
  disable_on_destroy = false
}

# ── App Terraform CI Infrastructure ──────────────────────────────────────────

# Versioned bucket holding the `terraform/app/` stack's remote state.
resource "google_storage_bucket" "app_tfstate" {
  name          = "${var.gcp_project_id}-app-tfstate"
  location      = var.region
  force_destroy = false

  uniform_bucket_level_access = true

  versioning {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

# Dedicated CI service account used by GitHub Actions to apply `terraform/app/`.
resource "google_service_account" "terraform" {
  account_id   = var.terraform_sa_account_id
  display_name = "Terraform CI"
  description  = "Used by GitHub Actions to plan and apply Atrium app Terraform"
}

resource "google_storage_bucket_iam_member" "terraform_state_admin" {
  bucket = google_storage_bucket.app_tfstate.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.terraform.email}"
}

# Secret container for the Terraform CI SA key (value uploaded out-of-band).
resource "google_secret_manager_secret" "terraform_sa_key" {
  secret_id = "GOOGLE_CREDENTIALS"
  replication {
    auto {}
  }
  depends_on = [google_project_service.secretmanager]
  lifecycle {
    prevent_destroy = true
  }
}

# ── App Runtime Service Account (Vertex AI TTS + Refine + Aligner) ──────────

resource "google_service_account" "app_runtime" {
  account_id   = var.runtime_sa_account_id
  display_name = "Atrium app runtime"
  description  = "Used by Atrium (Vercel + Cloud Run aligner) to call Vertex AI"
}

resource "google_project_iam_member" "app_runtime_aiplatform" {
  project    = var.gcp_project_id
  role       = "roles/aiplatform.user"
  member     = "serviceAccount:${google_service_account.app_runtime.email}"
  depends_on = [google_project_service.aiplatform]
}

# Secret container for the runtime SA JSON key (value uploaded out-of-band).
resource "google_secret_manager_secret" "app_runtime_key" {
  secret_id = "GOOGLE_APPLICATION_CREDENTIALS_JSON"
  replication {
    auto {}
  }
  depends_on = [google_project_service.secretmanager]
  lifecycle {
    prevent_destroy = true
  }
}

# Narrow per-secret grants for Terraform CI SA.
# Both roles are required for `google_secret_manager_secret_version` with
# version = "latest": `secretAccessor` reads payload, `viewer` resolves "latest".
resource "google_secret_manager_secret_iam_member" "terraform_runtime_key_access" {
  secret_id = google_secret_manager_secret.app_runtime_key.id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.terraform.email}"
}

resource "google_secret_manager_secret_iam_member" "terraform_runtime_key_viewer" {
  secret_id = google_secret_manager_secret.app_runtime_key.id
  role      = "roles/secretmanager.viewer"
  member    = "serviceAccount:${google_service_account.terraform.email}"
}

# Narrow grants for additional app-side Secret Manager secrets wired into Vercel
# by `terraform/app/env_vars.tf` (created out-of-band with real secret values).
resource "google_secret_manager_secret_iam_member" "terraform_app_secret_accessor" {
  for_each  = var.app_tf_readable_secrets
  secret_id = "projects/${var.gcp_project_id}/secrets/${each.key}"
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.terraform.email}"
}

resource "google_secret_manager_secret_iam_member" "terraform_app_secret_viewer" {
  for_each  = var.app_tf_readable_secrets
  secret_id = "projects/${var.gcp_project_id}/secrets/${each.key}"
  role      = "roles/secretmanager.viewer"
  member    = "serviceAccount:${google_service_account.terraform.email}"
}

# ── Optional: Public Book Page Images Bucket ─────────────────────────────────

resource "google_storage_bucket" "book_page_images" {
  count         = var.enable_book_page_images_bucket ? 1 : 0
  name          = "${var.gcp_project_id}-book-page-images"
  location      = var.region
  force_destroy = false

  uniform_bucket_level_access = true
  public_access_prevention    = "inherited"

  cors {
    origin          = ["*"]
    method          = ["GET", "HEAD"]
    response_header = ["Content-Type", "Range", "Content-Range"]
    max_age_seconds = 3600
  }
}

resource "google_storage_bucket_iam_member" "book_page_images_public_read" {
  count  = var.enable_book_page_images_bucket ? 1 : 0
  bucket = google_storage_bucket.book_page_images[0].name
  role   = "roles/storage.objectViewer"
  member = "allUsers"
}

resource "google_storage_bucket_iam_member" "book_page_images_writer" {
  count  = (var.enable_book_page_images_bucket && var.book_page_images_writer_sa != "") ? 1 : 0
  bucket = google_storage_bucket.book_page_images[0].name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${var.book_page_images_writer_sa}"
}

# ── Optional: Forced-Alignment Cloud Run IAM Grants (owner-applied) ──────────
# Kept in bootstrap/ so the CI Terraform SA never needs project-level setIamPolicy.

resource "google_project_iam_member" "aligner_ci_run_developer" {
  count   = var.enable_aligner ? 1 : 0
  project = var.gcp_project_id
  role    = "roles/run.developer"
  member  = "serviceAccount:${google_service_account.terraform.email}"
}

resource "google_service_account_iam_member" "aligner_ci_act_as_runtime" {
  count              = var.enable_aligner ? 1 : 0
  service_account_id = google_service_account.app_runtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.terraform.email}"
}

resource "google_secret_manager_secret_iam_member" "aligner_supabase_secret_accessor" {
  count     = var.enable_aligner ? 1 : 0
  secret_id = "projects/${var.gcp_project_id}/secrets/${var.aligner_supabase_secret_name}"
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.app_runtime.email}"
}

resource "google_secret_manager_secret_iam_member" "aligner_sentry_accessor" {
  count     = (var.enable_aligner && var.enable_aligner_sentry) ? 1 : 0
  secret_id = "projects/${var.gcp_project_id}/secrets/SENTRY_DSN"
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.app_runtime.email}"
}
