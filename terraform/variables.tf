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

variable "cloudflare_api_token" {
  description = "Cloudflare API token with Zone+DNS read/write on all zones (GH secret CLOUDFLARE_CI_TOKEN, account token 'claude-ci')"
  type        = string
  sensitive   = true
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID for atriumreader.com"
  type        = string
  default     = "cc42682ed36fd885717ce8dd583759a8"
}

variable "cloudflare_account_id" {
  description = "Cloudflare account that owns all zones"
  type        = string
  default     = "489d0964416563359b6bb80caf4f2028"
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

# Stripe billing. Bootstrap: the four keys already live in Secret Manager
# (STRIPE_PROD_* / STRIPE_SANDBOX_* publishable+secret) with the terraform CI SA
# granted secretAccessor. Before flipping this on, the operator ALSO creates the
# two webhook signing secrets (STRIPE_PROD_WEBHOOK_SECRET /
# STRIPE_SANDBOX_WEBHOOK_SECRET) when setting up the Stripe webhook endpoints.
# Then set `TF_VAR_enable_stripe=true` in the Terraform workflow to wire them into
# Vercel (production→live keys, preview/development→sandbox keys). Until then the
# app no-ops billing (no keys → the Stripe client is inert).
variable "enable_stripe" {
  description = "Wire Stripe env vars from Secret Manager (prod=live, preview/dev=sandbox)"
  type        = bool
  default     = false
}

# (The Realtime alignment delivery path — var.enable_realtime_alignment +
# SUPABASE_JWT_SECRET — was retired in PR5: the same-origin marker stream replaced
# Supabase Realtime, so the browser no longer mints a JWT. Any SM SUPABASE_JWT_SECRET
# that was created is now unused and an operator can delete it.)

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

# Co-located synth (PR3): grants the aligner runtime SA project-level roles/aiplatform.user (for
# its own Vertex TTS). OFF by default and SEPARATE from enable_aligner because a project-IAM grant
# needs setIamPolicy, which the auto-apply terraform CI SA lacks — so the auto-apply must SKIP it
# (stays green) and an OPERATOR applies it with elevated creds (`TF_VAR_enable_aligner_synth=true`).
# Inert in practice: the runtime SA already holds aiplatform.user out-of-band (the app's TTS SA).
variable "enable_aligner_synth" {
  description = "Grant the aligner runtime SA project-level Vertex (aiplatform.user); operator-applied (CI SA can't setIamPolicy). Default false keeps the auto-apply green."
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

# ── PostHog (product analytics) ───────────────────────────────────────────────
# One PostHog project PER environment, wired to NEXT_PUBLIC_POSTHOG_KEY per Vercel
# target (prod→prod token, preview→preview token). The tokens are PUBLIC client-side
# capture keys (phc_…), so they are PLAIN tfvars — NOT sourced from Secret Manager,
# NOT `sensitive`. Empty (default) = the resource is skipped and the app no-ops
# analytics, so `terraform plan` stays green until the operator fills the tokens.
variable "posthog_project_token_prod" {
  description = "PUBLIC PostHog project token (phc_…) for the Atrium Prod project → NEXT_PUBLIC_POSTHOG_KEY on production. Empty = skip."
  type        = string
  default     = ""
}

variable "posthog_project_token_preview" {
  description = "PUBLIC PostHog project token (phc_…) for the Atrium Preview project → NEXT_PUBLIC_POSTHOG_KEY on preview. Empty = skip."
  type        = string
  default     = ""
}

variable "posthog_host" {
  description = "PostHog ingest host → NEXT_PUBLIC_POSTHOG_HOST (US Cloud)."
  type        = string
  default     = "https://us.i.posthog.com"
}

# Real-auth preview: previews normally stub auth (DISABLE_AUTH=true → the
# test@test.com account, safe against the shared prod DB). Setting this to a
# git branch name adds a BRANCH-SCOPED DISABLE_AUTH=false override, so that ONE
# branch's preview runs the real Google OAuth flow (the redirect proxy + auth
# secrets are already preview-targeted) — for validating signup-dependent
# features (attribution, promos, claim-on-signup) before merge. Empty = off.
# Sign in with the designated test account, NOT a personal one: preview code
# reads/writes the REAL prod DB row of whoever signs in.
variable "real_auth_preview_branch" {
  description = "Git branch whose preview deploys run real Google OAuth (branch-scoped DISABLE_AUTH=false). Empty = all previews keep the stubbed test user."
  type        = string
  default     = ""
}
