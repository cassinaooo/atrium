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
