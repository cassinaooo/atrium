# ── Forced-Alignment Service (Cloud Run, Python PyTorch) ─────────────────────
# Gated on var.enable_aligner (default false). Privileged project/SA/secret IAM
# grants live in `terraform/bootstrap/` (`enable_aligner = true`) so CI's
# `terraform@` SA never requires project-level setIamPolicy.

locals {
  aligner_enabled  = var.enable_aligner ? 1 : 0
  aligner_sentry   = (var.enable_aligner && var.enable_sentry) ? 1 : 0
  aligner_ci_grant = (var.enable_aligner && var.aligner_ci_service_account != "") ? 1 : 0
  aligner_repo_id  = "aligner"
}

resource "google_artifact_registry_repository" "aligner" {
  count         = local.aligner_enabled
  location      = var.aligner_region
  repository_id = local.aligner_repo_id
  format        = "DOCKER"
  description   = "Forced-alignment service images"
  project       = var.gcp_project_id

  cleanup_policy_dry_run = false

  cleanup_policies {
    id     = "keep-recent"
    action = "KEEP"
    most_recent_versions {
      keep_count = 10
    }
  }

  cleanup_policies {
    id     = "delete-old"
    action = "DELETE"
    condition {
      older_than = "2592000s" # 30 days
    }
  }
}

resource "google_cloud_run_v2_service" "aligner" {
  count               = local.aligner_enabled
  name                = "aligner"
  location            = var.aligner_region
  project             = var.gcp_project_id
  deletion_protection = false
  ingress             = "INGRESS_TRAFFIC_ALL" # IAM authentication still required

  template {
    service_account                  = var.aligner_runtime_service_account
    timeout                          = "300s"
    max_instance_request_concurrency = 4

    scaling {
      min_instance_count = 0
      max_instance_count = 50
    }

    containers {
      image = var.aligner_image

      resources {
        limits = {
          cpu    = "4"
          memory = "4Gi"
        }
        cpu_idle = true
      }

      env {
        name  = "ALIGNER_THREADS"
        value = "2"
      }
      env {
        name  = "SUPABASE_URL"
        value = var.supabase_url
      }
      env {
        name = "SUPABASE_SERVICE_KEY"
        value_source {
          secret_key_ref {
            secret  = var.aligner_supabase_secret_name
            version = "latest"
          }
        }
      }

      dynamic "env" {
        for_each = local.aligner_sentry == 1 ? [1] : []
        content {
          name  = "SENTRY_ENVIRONMENT"
          value = "production"
        }
      }
      dynamic "env" {
        for_each = local.aligner_sentry == 1 ? [1] : []
        content {
          name  = "SENTRY_TRACES_SAMPLE_RATE"
          value = "1.0"
        }
      }
      dynamic "env" {
        for_each = local.aligner_sentry == 1 ? [1] : []
        content {
          name = "SENTRY_DSN"
          value_source {
            secret_key_ref {
              secret  = "SENTRY_DSN"
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }
}

# Resource-level invoker binding (scoped to this Cloud Run service).
resource "google_cloud_run_v2_service_iam_member" "aligner_invoker" {
  count    = local.aligner_enabled
  name     = google_cloud_run_v2_service.aligner[0].name
  location = var.aligner_region
  project  = var.gcp_project_id
  role     = "roles/run.invoker"
  member   = "serviceAccount:${var.aligner_runtime_service_account}"
}

# Resource-level Artifact Registry writer binding for CI image pushes.
resource "google_artifact_registry_repository_iam_member" "aligner_ci_ar_writer" {
  count      = local.aligner_ci_grant
  location   = var.aligner_region
  repository = google_artifact_registry_repository.aligner[0].repository_id
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${var.aligner_ci_service_account}"
  project    = var.gcp_project_id
}

# ── Wire Aligner URL & Feature Flag to Vercel ────────────────────────────────

resource "vercel_project_environment_variable" "aligner_url" {
  count      = local.aligner_enabled
  project_id = local.project_id
  team_id    = local.team_id
  key        = "ALIGNER_URL"
  value      = google_cloud_run_v2_service.aligner[0].uri
  target     = local.prod_preview
}

resource "vercel_project_environment_variable" "aligner_feature_flag" {
  count      = local.aligner_enabled
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_ALIGNMENT_ENABLED"
  value      = "true"
  target     = local.prod_preview
}

output "aligner_url" {
  value       = var.enable_aligner ? google_cloud_run_v2_service.aligner[0].uri : null
  description = "Cloud Run URL of the aligner (also wired to Vercel as ALIGNER_URL)"
}

output "aligner_live_revision" {
  value       = var.enable_aligner ? google_cloud_run_v2_service.aligner[0].latest_created_revision : ""
  description = "Revision Terraform last created for the aligner"
}
