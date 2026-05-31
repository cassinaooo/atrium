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
