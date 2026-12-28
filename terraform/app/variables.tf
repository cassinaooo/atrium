variable "vercel_api_token" {
  description = "Vercel API token (Settings → Tokens)"
  type        = string
  sensitive   = true
}

variable "vercel_team_id" {
  description = "Vercel team ID (starts with team_)"
  type        = string
}

variable "vercel_project_name" {
  description = "Vercel project name for the Next.js app"
  type        = string
  default     = "atrium"
}

variable "landing_project_name" {
  description = "Vercel project name for the optional static landing page"
  type        = string
  default     = "atrium-landing"
}

variable "github_repo" {
  description = "GitHub repository in owner/name format connected to Vercel"
  type        = string
}

variable "ci_managed_previews" {
  description = "Skip Vercel automatic preview git-builds (CI drives previews via preview-deploy.yml)"
  type        = bool
  default     = false
}

variable "gcp_project_id" {
  description = "GCP project hosting Secret Manager secrets, Vertex AI, and optional Cloud Run aligner"
  type        = string
  default     = ""
}

# ── Core App Secrets ─────────────────────────────────────────────────────────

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

# ── Brand / Domains / Optional Cloudflare DNS ────────────────────────────────

variable "app_domain" {
  description = "Canonical production domain (e.g. atrium.example.com). Empty skips custom-domain resources and OAuth redirect proxy."
  type        = string
  default     = ""
}

variable "alias_domains" {
  description = "Optional alias domains that 308-redirect to app_domain (e.g. short-link domain)"
  type        = set(string)
  default     = []
}

variable "short_link_origin" {
  description = "Origin for copied share links (NEXT_PUBLIC_SHORT_LINK_ORIGIN, e.g. https://short.example.com)"
  type        = string
  default     = ""
}

variable "landing_origin" {
  description = "Origin URL for the static landing project (LANDING_ORIGIN). Empty disables apex proxy rewrite."
  type        = string
  default     = ""
}

variable "legal_contact_email" {
  description = "Contact email displayed in Privacy Policy / account deletion errors (NEXT_PUBLIC_LEGAL_CONTACT_EMAIL)"
  type        = string
  default     = ""
}

variable "enable_landing" {
  description = "Provision a separate Vercel static project for landing/"
  type        = bool
  default     = false
}

variable "enable_cloudflare_dns" {
  description = "Manage DNS records for app_domain and alias_domains in Cloudflare (requires cloudflare_* vars)"
  type        = bool
  default     = false
}

variable "cloudflare_api_token" {
  description = "Cloudflare API token with Zone+DNS read/write (only needed when enable_cloudflare_dns = true)"
  type        = string
  sensitive   = true
  default     = ""
}

variable "cloudflare_account_id" {
  description = "Cloudflare account ID owning the DNS zones"
  type        = string
  default     = ""
}

variable "cloudflare_zone_id" {
  description = "Cloudflare zone ID for app_domain"
  type        = string
  default     = ""
}

variable "vercel_apex_ips" {
  description = "Vercel anycast A-record IPs for app_domain"
  type        = list(string)
  default     = ["216.198.79.1", "64.29.17.1"]
}

variable "vercel_cname_target" {
  description = "Vercel project CNAME target returned by Vercel domain config"
  type        = string
  default     = "cname.vercel-dns.com"
}

# ── Optional Integrations (all default false for friction-free bootstrap) ────

variable "disable_billing" {
  description = "Set DISABLE_BILLING=true on Vercel so all users get unrestricted access without Stripe"
  type        = bool
  default     = true
}

variable "enable_vertex_tts" {
  description = "Wire GOOGLE_APPLICATION_CREDENTIALS_JSON from GCP Secret Manager for Vertex AI TTS & Refine"
  type        = bool
  default     = false
}

variable "enable_sentry" {
  description = "Wire Sentry DSN + source-map upload vars from GCP Secret Manager"
  type        = bool
  default     = false
}

variable "enable_push" {
  description = "Wire VAPID Web Push env vars from GCP Secret Manager"
  type        = bool
  default     = false
}

variable "enable_direct_pg" {
  description = "Wire DATABASE_URL (Supabase Supavisor pooler) from GCP Secret Manager"
  type        = bool
  default     = false
}

variable "enable_mcp" {
  description = "Wire MCP_AUTH_SECRET from GCP Secret Manager + MCP_ISSUER_URL for the MCP connector"
  type        = bool
  default     = false
}

variable "enable_stripe" {
  description = "Wire Stripe env vars from GCP Secret Manager (production=live, preview=sandbox)"
  type        = bool
  default     = false
}

variable "stripe_live_product_id" {
  description = "Optional Stripe live product ID (STRIPE_LIVE_PRODUCT_ID)"
  type        = string
  default     = ""
}

variable "stripe_sandbox_product_id" {
  description = "Optional Stripe sandbox product ID (STRIPE_SANDBOX_PRODUCT_ID)"
  type        = string
  default     = ""
}

# ── Forced-Alignment Service (Cloud Run) ─────────────────────────────────────

variable "enable_aligner" {
  description = "Provision the forced-alignment Cloud Run service + Artifact Registry (requires enable_aligner = true in terraform/bootstrap/)"
  type        = bool
  default     = false
}

variable "aligner_region" {
  description = "Cloud Run + Artifact Registry region for the aligner"
  type        = string
  default     = "us-central1"
}

variable "aligner_runtime_service_account" {
  description = "Runtime SA email the Cloud Run service runs as AND that Vercel invokes with"
  type        = string
  default     = ""
}

variable "aligner_ci_service_account" {
  description = "CI SA email granted run.developer + artifactregistry.writer + actAs on the runtime SA"
  type        = string
  default     = ""
}

variable "aligner_supabase_secret_name" {
  description = "Secret Manager secret holding the Supabase service key read by the aligner"
  type        = string
  default     = "SUPABASE_SERVICE_KEY"
}

variable "aligner_image" {
  description = "Initial container image for the Cloud Run service (CI overwrites via gcloud run deploy)"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

# ── PostHog (Product Analytics) ──────────────────────────────────────────────

variable "posthog_project_token_prod" {
  description = "Public PostHog project capture token (phc_…) for production. Empty skips."
  type        = string
  default     = ""
}

variable "posthog_project_token_preview" {
  description = "Public PostHog project capture token (phc_…) for preview. Empty skips."
  type        = string
  default     = ""
}

variable "posthog_host" {
  description = "PostHog ingest host (NEXT_PUBLIC_POSTHOG_HOST)"
  type        = string
  default     = "https://us.i.posthog.com"
}

# ── Preview Auth Controls ────────────────────────────────────────────────────

variable "disable_auth_on_preview" {
  description = "Set DISABLE_AUTH=true on Vercel Preview deployments (keep Vercel Deployment Protection ON!)"
  type        = bool
  default     = false
}

variable "real_auth_preview_branch" {
  description = "Optional git branch whose preview deploys override DISABLE_AUTH=false to test real Google OAuth"
  type        = string
  default     = ""
}
