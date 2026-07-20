# ── Forced-alignment service (Cloud Run, Python torch) ───────────────────────
# All resources gated on var.enable_aligner (default false) so the auto-apply
# terraform.yml stays green until the OPERATOR bootstraps this with elevated creds
# (see variables.tf "enable_aligner"). The reader-app CI SA cannot create SAs /
# Cloud Run / IAM, so it never applies these — but once bootstrapped, aligner.yml
# redeploys the image (the CI grants below make that possible).
#
# Identity model (spec §2.4): the service RUNS AS the existing runtime SA, and the
# SAME SA is what Vercel authenticates as — so granting that SA run.invoker lets
# Vercel call the service with a Google ID token, no shared secret.

locals {
  aligner_enabled     = var.enable_aligner ? 1 : 0
  aligner_ci_grant    = (var.enable_aligner && var.aligner_ci_service_account != "") ? 1 : 0
  aligner_synth_grant = (var.enable_aligner && var.enable_aligner_synth) ? 1 : 0
  aligner_repo_id     = "aligner"
}

# Artifact Registry repo for the image (CI builds → pushes here). Every deploy
# (live + tagged previews) pushes a :${SHA} image, so a cleanup policy keeps the
# repo from growing forever: keep the most-recent images, delete the rest once
# they age out. keep_count is evaluated first, so the live/recent images are always
# protected regardless of age.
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

# The Supabase SERVICE key the aligner reads at runtime. The operator creates the
# secret value in Secret Manager; we reference it (and mount it as an env var via
# secret_key_ref below, so the key never lands in terraform state).
data "google_secret_manager_secret" "aligner_supabase_key" {
  count     = local.aligner_enabled
  secret_id = var.aligner_supabase_secret_name
  project   = var.gcp_project_id
}

# Runtime SA may read that secret.
resource "google_secret_manager_secret_iam_member" "aligner_secret_accessor" {
  count     = local.aligner_enabled
  secret_id = data.google_secret_manager_secret.aligner_supabase_key[0].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${var.aligner_runtime_service_account}"
}

# Sentry DSN (reuses the app's existing SENTRY_DSN secret) so the service ships its
# errors + structured logs to the same Sentry org, tagged service=aligner. Mounted
# as an env var via secret_key_ref (never in tfstate); runtime SA gets accessor.
data "google_secret_manager_secret" "aligner_sentry_dsn" {
  count     = local.aligner_enabled
  secret_id = "SENTRY_DSN"
  project   = var.gcp_project_id
}

resource "google_secret_manager_secret_iam_member" "aligner_sentry_accessor" {
  count     = local.aligner_enabled
  secret_id = data.google_secret_manager_secret.aligner_sentry_dsn[0].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${var.aligner_runtime_service_account}"
}

# Co-located synth (PR3): the aligner's /synth endpoint synthesizes TTS via Vertex using ADC
# (the runtime SA — no JSON key). Project-level Vertex access, codified here.
#
# GATED ON enable_aligner_synth (default FALSE) — NOT enable_aligner — ON PURPOSE: a project-level
# `google_project_iam_member` needs resourcemanager.projects.setIamPolicy, which the AUTO-APPLY
# terraform CI SA (`terraform@…`) lacks. With the flag false the CI plan excludes it, so prod
# `terraform apply` stays green; an OPERATOR provisions it with elevated creds via
# `TF_VAR_enable_aligner_synth=true terraform apply` (same operator-bootstrap pattern as the rest
# of this module). Currently inert anyway: the runtime SA `reader-app-runtime@` ALREADY holds
# aiplatform.user (it's the app's snippet-TTS Vertex SA = GOOGLE_APPLICATION_CREDENTIALS_JSON), so
# /synth works whether or not this is applied — the resource just keeps the grant DECLARED in IaC.
resource "google_project_iam_member" "aligner_vertex_user" {
  count   = local.aligner_synth_grant
  project = var.gcp_project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${var.aligner_runtime_service_account}"
}

# The service. Runs as the runtime SA, no public access (IAM-gated invocation).
resource "google_cloud_run_v2_service" "aligner" {
  count               = local.aligner_enabled
  name                = "aligner"
  location            = var.aligner_region
  project             = var.gcp_project_id
  deletion_protection = false
  ingress             = "INGRESS_TRAFFIC_ALL" # IAM still required to invoke

  template {
    service_account = var.aligner_runtime_service_account
    timeout         = "300s"
    # A session START fires several alignments AT ONCE (the warm-ahead window + each
    # paragraph's cold-tee POST /align/stream). At concurrency=1 that burst (~5 wide,
    # measured) needed ~5 instances, so instances 2..N cold-booted (~20s torch+model
    # load) and the request routed to one waited — the "one slow paragraph" cold-start
    # (#131). At 4 the single WARM instance (min below) absorbs the whole burst, so
    # cold-boots drop ~4 → 0-1 with NO extra idle cost. The forward pass is CPU-heavy,
    # so this only works WITH the ALIGNER_THREADS cap below: a 4-core benchmark
    # (== this 4 vCPU instance) showed conc=4 UNcapped (4 threads/align = 16/4)
    # thrashes to rtf 1.6x AND drops aggregate throughput below baseline, while
    # conc=4 + ALIGNER_THREADS=2 holds rtf ~2x per align (still ahead of the 1x
    # playhead) at full agg throughput. Memory is fine: the streaming path emits in
    # ~5s windows (tiny attention), not a full-clip pass, so 4 concurrent stays well
    # under 4 GiB.
    max_instance_request_concurrency = 4

    scaling {
      # Scale to zero when idle — no warm instance, no ~R$270/mo (4 vCPU + 4 GiB) idle cost.
      # Tradeoff: the FIRST play after a cold period eats a cold start (container boot +
      # ~360 MB model load), which blows the streaming deadline and drops that paragraph to
      # the estimate + batch backstop; subsequent plays hit the now-warm instance. Set
      # min_instance_count back to 1 to keep one instance warm if that first-play latency
      # matters more than the idle cost.
      min_instance_count = 0
      # Raised 5 -> 50 (capacity headroom; see docs/capacity-estimate.md / PR #250).
      # 5x4=20 in-flight paragraphs saturated at ~9-22 concurrent cold listeners; 50
      # lifts that ~10x. Safe knob: scale-to-zero keeps idle cost at $0 (pay only for
      # actual concurrent synth), and 50x4=200 vCPU stays within Cloud Run's default
      # regional CPU quota (200 would need a quota bump + a Vertex-quota increase).
      max_instance_count = 50
    }

    containers {
      image = var.aligner_image

      resources {
        limits = {
          cpu    = "4"   # int8 RTF ~5 at 4 vCPU (FEASIBILITY_REPORT)
          memory = "4Gi" # peak ~1.6 GB at paragraph lengths, headroom for the model
        }
        cpu_idle = true
      }

      env {
        # torch intra-op threads PER inference. Must pair with concurrency above: at
        # concurrency=4 on 4 vCPU, "4" would oversubscribe (16 threads/4 cores → thrash).
        # "2" gives concurrent aligns 2 threads each (8/4, measured no penalty: rtf ~2x at
        # a 4-wide burst) while a LOW-traffic single align still gets 2 cores (~2x the
        # rtf of a "1" cap) — the common case. model.py reads this into torch.set_num_threads.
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
            secret  = data.google_secret_manager_secret.aligner_supabase_key[0].secret_id
            version = "latest"
          }
        }
      }
      env {
        name  = "SENTRY_ENVIRONMENT"
        value = "production"
      }
      # Full tracing on this low-volume backend; a continued trace still honors the
      # head's (browser/Next) sampling decision via propagation.
      env {
        name  = "SENTRY_TRACES_SAMPLE_RATE"
        value = "1.0"
      }
      env {
        name = "SENTRY_DSN"
        value_source {
          secret_key_ref {
            secret  = data.google_secret_manager_secret.aligner_sentry_dsn[0].secret_id
            version = "latest"
          }
        }
      }
    }
  }

  lifecycle {
    # CI's `gcloud run deploy` sets the real image; don't let terraform revert it.
    ignore_changes = [template[0].containers[0].image, client, client_version]
  }

  depends_on = [
    google_secret_manager_secret_iam_member.aligner_secret_accessor,
    google_secret_manager_secret_iam_member.aligner_sentry_accessor,
  ]
}

# Vercel (running as the runtime SA) may invoke the service → ID-token auth.
resource "google_cloud_run_v2_service_iam_member" "aligner_invoker" {
  count    = local.aligner_enabled
  name     = google_cloud_run_v2_service.aligner[0].name
  location = var.aligner_region
  project  = var.gcp_project_id
  role     = "roles/run.invoker"
  member   = "serviceAccount:${var.aligner_runtime_service_account}"
}

# ── CI deploy grants ─────────────────────────────────────────────────────────
# Let the GitHub deploy workflow's SA build/push images and deploy new revisions
# WITHOUT terraform (ongoing redeploys), and actAs the runtime SA so the deployed
# revision can run as it. Gated on the CI SA email being provided.
resource "google_project_iam_member" "aligner_ci_run_developer" {
  count   = local.aligner_ci_grant
  project = var.gcp_project_id
  role    = "roles/run.developer"
  member  = "serviceAccount:${var.aligner_ci_service_account}"
}

resource "google_artifact_registry_repository_iam_member" "aligner_ci_ar_writer" {
  count      = local.aligner_ci_grant
  location   = var.aligner_region
  repository = google_artifact_registry_repository.aligner[0].repository_id
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${var.aligner_ci_service_account}"
  project    = var.gcp_project_id
}

# actAs the runtime SA (required to deploy a revision that runs as it).
resource "google_service_account_iam_member" "aligner_ci_act_as_runtime" {
  count              = local.aligner_ci_grant
  service_account_id = "projects/${var.gcp_project_id}/serviceAccounts/${var.aligner_runtime_service_account}"
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${var.aligner_ci_service_account}"
}

# ── Wire the service URL to Vercel so the app knows where to POST ─────────────
resource "vercel_project_environment_variable" "aligner_url" {
  count      = local.aligner_enabled
  project_id = local.project_id
  team_id    = local.team_id
  key        = "ALIGNER_URL"
  value      = google_cloud_run_v2_service.aligner[0].uri
  target     = local.prod_preview
}

# Feature flag: enable the read-through + warm + client upgrade. Estimate stays
# the default until this is "true" (so the service can be deployed + backfilled
# before any client traffic depends on it).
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

# The revision terraform's resource last created — read by terraform.yml after apply to
# re-pin traffic to it. A terraform-only CONFIG change (concurrency/env/scaling) mints a
# new revision but, because the service pins traffic BY NAME (the #120 preview-isolation),
# leaves it at 0% — so without an explicit re-pin a config change silently never serves
# (the #132 incident). Empty when the aligner is disabled.
output "aligner_live_revision" {
  value       = var.enable_aligner ? google_cloud_run_v2_service.aligner[0].latest_created_revision : ""
  description = "Revision terraform last created for the aligner (terraform.yml re-pins traffic to it)."
}
