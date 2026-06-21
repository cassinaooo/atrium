variable "vercel_api_token" {
  description = "Vercel API token (Settings → Tokens)"
  type        = string
  sensitive   = true
}

variable "vercel_team_id" {
  description = "Vercel team ID (starts with team_)"
  type        = string
  default     = "team_ZUV9snRPvaIUeUq4CEKD90LD"
}

variable "gcp_project_id" {
  description = "GCP project that holds the Secret Manager secrets (TTS SA key)"
  type        = string
  default     = "reader-app-496702"
}

variable "auth_secret" {
  description = "NextAuth AUTH_SECRET — run: openssl rand -base64 32"
  type        = string
  sensitive   = true
}

variable "auth_google_id" {
  description = "Google OAuth client ID"
  type        = string
  sensitive   = true
}

variable "auth_google_secret" {
  description = "Google OAuth client secret"
  type        = string
  sensitive   = true
}

variable "supabase_url" {
  description = "Supabase project URL (NEXT_PUBLIC_SUPABASE_URL)"
  type        = string
}

variable "supabase_publishable_key" {
  description = "Supabase publishable key (NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)"
  type        = string
}

variable "supabase_secret_key" {
  description = "Supabase secret key (SUPABASE_SECRET_KEY)"
  type        = string
  sensitive   = true
}

# Web Push (incoming-share notifications). OFF by default so `terraform plan`
# stays green BEFORE the VAPID secrets exist in Secret Manager. To enable push
# in prod/preview: (1) create the SM secrets VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
# / VAPID_SUBJECT (keypair from `npx web-push generate-vapid-keys`) and grant the
# terraform CI service account secretAccessor on them, then (2) set
# `TF_VAR_enable_push=true` in the Terraform workflow. Until then the app simply
# no-ops push (no keys → src/lib/push.ts is inert).
variable "enable_push" {
  description = "Wire VAPID Web Push env vars from Secret Manager (requires the secrets to exist)"
  type        = bool
  default     = false
}

# Realtime alignment delivery. OFF by default so `terraform plan` stays green
# BEFORE the secret exists. To enable: (1) create the SM secret SUPABASE_JWT_SECRET
# (the Supabase project's JWT secret — Project Settings → API → JWT Secret) and grant
# the terraform CI service account secretAccessor on it, then (2) set
# `TF_VAR_enable_realtime_alignment=true`. Until then /api/realtime/token returns 204
# and the client receives alignment via the bounded poll (no realtime streaming).
variable "enable_realtime_alignment" {
  description = "Wire SUPABASE_JWT_SECRET from Secret Manager so the browser can mint a Supabase JWT and receive streaming alignment_ready rows over Realtime (requires the secret to exist)"
  type        = bool
  default     = false
}

# Direct-Postgres data path (feature/direct-pg). OFF by default so `terraform
# plan` stays green BEFORE the DATABASE_URL secret exists in Secret Manager. To
# enable: (1) create the SM secret DATABASE_URL holding the Supabase **Supavisor
# transaction pooler** connection string (host `*.pooler.supabase.com`, port
# 6543, the `postgres` role — same project, just the pooled endpoint), and grant
# the terraform CI service account secretAccessor on it; then (2) set
# `TF_VAR_enable_direct_pg=true` in the Terraform workflow. Until then nothing
# reads DATABASE_URL in prod (Storage still uses the supabase-js secret key).
variable "enable_direct_pg" {
  description = "Wire the DATABASE_URL (Supabase pooler) env var from Secret Manager (requires the secret to exist)"
  type        = bool
  default     = false
}

# ── Forced-alignment service (Cloud Run) ─────────────────────────────────────
# OFF by default so `terraform plan/apply` (the auto-apply terraform.yml) stays
# green BEFORE the privileged resources are bootstrapped. The aligner module
# CREATES a runtime SA binding, an Artifact Registry repo, a Cloud Run service and
# IAM grants — privileged ops the terraform CI SA lacks. So the OPERATOR runs the
# first apply with elevated creds: (1) create the SUPABASE_SERVICE_KEY secret in
# Secret Manager, (2) set TF_VAR_enable_aligner=true (+ the CI SA email below),
# (3) `terraform apply`. After that, CI redeploys the image via aligner.yml.
variable "enable_aligner" {
  description = "Provision the forced-alignment Cloud Run service + IAM (operator bootstraps this)"
  type        = bool
  default     = false
}

variable "aligner_region" {
  description = "Cloud Run + Artifact Registry region for the aligner"
  type        = string
  default     = "us-central1"
}

variable "aligner_runtime_service_account" {
  description = "Existing runtime SA the Cloud Run service runs as AND that Vercel invokes with (must equal the GOOGLE_APPLICATION_CREDENTIALS_JSON SA so the ID-token path works)"
  type        = string
  default     = "reader-app-runtime@reader-app-496702.iam.gserviceaccount.com"
}

variable "aligner_ci_service_account" {
  description = "SA email the GitHub deploy workflow (aligner.yml) authenticates as; granted run.developer + artifactregistry.writer + actAs on the runtime SA. Empty = skip the CI grants (operator fills at bootstrap)."
  type        = string
  default     = ""
}

variable "aligner_supabase_secret_name" {
  description = "Secret Manager secret holding the Supabase SERVICE key the aligner reads (operator creates it)"
  type        = string
  default     = "SUPABASE_SERVICE_KEY"
}

# Placeholder image for the FIRST apply (the real image doesn't exist until CI
# pushes it). ignore_changes on the container image means CI's `gcloud run deploy`
# is authoritative thereafter and terraform won't revert it.
variable "aligner_image" {
  description = "Initial container image for the Cloud Run service (CI overwrites it)"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
