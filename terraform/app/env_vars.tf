locals {
  project_id   = vercel_project.reader_app.id
  team_id      = var.vercel_team_id
  prod_preview = toset(["production", "preview"])
  # OAuth redirect proxy (NextAuth AUTH_REDIRECT_PROXY_URL). Point it at your
  # OWNED brand domain (var.app_domain), never a *.vercel.app host, so Google's
  # sign-in screen shows "to continue to <your-domain>". See docs/oauth-branding.md.
  proxy_url = var.app_domain != "" ? "https://${var.app_domain}/api/auth" : ""
}

# ── Shared Core Secrets (production + preview) ───────────────────────────────

resource "vercel_project_environment_variable" "auth_secret" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_SECRET"
  value      = var.auth_secret
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "auth_google_id" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_GOOGLE_ID"
  value      = var.auth_google_id
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "auth_google_secret" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_GOOGLE_SECRET"
  value      = var.auth_google_secret
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "supabase_url" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SUPABASE_URL"
  value      = var.supabase_url
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "supabase_publishable_key" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
  value      = var.supabase_publishable_key
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "supabase_secret_key" {
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SUPABASE_SECRET_KEY"
  value      = var.supabase_secret_key
  target     = local.prod_preview
  sensitive  = true
}

# ── Brand / Self-Hosting Env Vars ────────────────────────────────────────────

resource "vercel_project_environment_variable" "app_domain" {
  count      = var.app_domain != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_APP_DOMAIN"
  value      = var.app_domain
  target     = local.prod_preview
}

resource "vercel_project_environment_variable" "short_link_origin" {
  count      = var.short_link_origin != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SHORT_LINK_ORIGIN"
  value      = var.short_link_origin
  target     = local.prod_preview
}

resource "vercel_project_environment_variable" "landing_origin" {
  count      = var.landing_origin != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "LANDING_ORIGIN"
  value      = var.landing_origin
  target     = local.prod_preview
}

resource "vercel_project_environment_variable" "legal_contact_email" {
  count      = var.legal_contact_email != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_LEGAL_CONTACT_EMAIL"
  value      = var.legal_contact_email
  target     = local.prod_preview
}

resource "vercel_project_environment_variable" "disable_billing" {
  count      = var.disable_billing ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DISABLE_BILLING"
  value      = "true"
  target     = local.prod_preview
}

# ── Vertex AI TTS & Refine ───────────────────────────────────────────────────

resource "vercel_project_environment_variable" "google_app_credentials_json" {
  count      = var.enable_vertex_tts ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "GOOGLE_APPLICATION_CREDENTIALS_JSON"
  value      = data.google_secret_manager_secret_version.google_app_credentials_json[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── Direct-Postgres (Supavisor transaction pooler) ───────────────────────────

resource "vercel_project_environment_variable" "database_url" {
  count      = var.enable_direct_pg ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DATABASE_URL"
  value      = data.google_secret_manager_secret_version.database_url[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── Auth Redirect Proxy (when app_domain is configured) ──────────────────────

resource "vercel_project_environment_variable" "auth_redirect_proxy_url_prod" {
  count      = local.proxy_url != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_REDIRECT_PROXY_URL"
  value      = local.proxy_url
  target     = toset(["production"])
}

resource "vercel_project_environment_variable" "auth_redirect_proxy_url_preview" {
  count      = local.proxy_url != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "AUTH_REDIRECT_PROXY_URL"
  value      = local.proxy_url
  target     = toset(["preview"])
}

# ── Preview-Only Auth Controls ───────────────────────────────────────────────

resource "vercel_project_environment_variable" "disable_auth" {
  count      = var.disable_auth_on_preview ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DISABLE_AUTH"
  value      = "true"
  target     = toset(["preview"])
}

resource "vercel_project_environment_variable" "disable_auth_real_branch" {
  count      = (var.disable_auth_on_preview && var.real_auth_preview_branch != "") ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "DISABLE_AUTH"
  value      = "false"
  target     = toset(["preview"])
  git_branch = var.real_auth_preview_branch
}

# ── Sentry (Client + Server Instrumentation) ─────────────────────────────────

resource "vercel_project_environment_variable" "next_public_sentry_dsn" {
  count      = var.enable_sentry ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_SENTRY_DSN"
  value      = data.google_secret_manager_secret_version.sentry_dsn[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_dsn" {
  count      = var.enable_sentry ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_DSN"
  value      = data.google_secret_manager_secret_version.sentry_dsn[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_ci_auth_token" {
  count      = var.enable_sentry ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_CI_AUTH_TOKEN"
  value      = data.google_secret_manager_secret_version.sentry_ci_auth_token[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_org" {
  count      = var.enable_sentry ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_ORG"
  value      = data.google_secret_manager_secret_version.sentry_org[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "sentry_project" {
  count      = var.enable_sentry ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "SENTRY_PROJECT"
  value      = data.google_secret_manager_secret_version.sentry_project[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── Web Push (VAPID) ─────────────────────────────────────────────────────────

resource "vercel_project_environment_variable" "vapid_public_key" {
  count      = var.enable_push ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "VAPID_PUBLIC_KEY"
  value      = data.google_secret_manager_secret_version.vapid_public_key[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "vapid_private_key" {
  count      = var.enable_push ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "VAPID_PRIVATE_KEY"
  value      = data.google_secret_manager_secret_version.vapid_private_key[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "vapid_subject" {
  count      = var.enable_push ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "VAPID_SUBJECT"
  value      = data.google_secret_manager_secret_version.vapid_subject[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

# ── MCP Connector ────────────────────────────────────────────────────────────

resource "vercel_project_environment_variable" "mcp_auth_secret" {
  count      = var.enable_mcp ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "MCP_AUTH_SECRET"
  value      = data.google_secret_manager_secret_version.mcp_auth_secret[0].secret_data
  target     = local.prod_preview
  sensitive  = true
}

resource "vercel_project_environment_variable" "mcp_issuer_url" {
  count      = (var.enable_mcp && var.app_domain != "") ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "MCP_ISSUER_URL"
  value      = "https://${var.app_domain}"
  target     = toset(["production"])
}

# ── PostHog (Product Analytics) ──────────────────────────────────────────────

resource "vercel_project_environment_variable" "posthog_key_prod" {
  count      = var.posthog_project_token_prod != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_POSTHOG_KEY"
  value      = var.posthog_project_token_prod
  target     = toset(["production"])
}

resource "vercel_project_environment_variable" "posthog_key_preview" {
  count      = var.posthog_project_token_preview != "" ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_POSTHOG_KEY"
  value      = var.posthog_project_token_preview
  target     = toset(["preview"])
}

resource "vercel_project_environment_variable" "posthog_host" {
  count      = (var.posthog_project_token_prod != "" || var.posthog_project_token_preview != "") ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_POSTHOG_HOST"
  value      = var.posthog_host
  target     = local.prod_preview
}

# ── Stripe Billing (production=live, preview=sandbox) ────────────────────────

locals {
  sandbox_targets = toset(["preview"])
}

resource "vercel_project_environment_variable" "stripe_secret_key_prod" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_SECRET_KEY"
  value      = data.google_secret_manager_secret_version.stripe_prod_secret_key[0].secret_data
  target     = toset(["production"])
  sensitive  = true
}

resource "vercel_project_environment_variable" "stripe_secret_key_sandbox" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_SECRET_KEY"
  value      = data.google_secret_manager_secret_version.stripe_sandbox_secret_key[0].secret_data
  target     = local.sandbox_targets
  sensitive  = true
}

resource "vercel_project_environment_variable" "stripe_webhook_secret_prod" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_WEBHOOK_SECRET"
  value      = data.google_secret_manager_secret_version.stripe_prod_webhook_secret[0].secret_data
  target     = toset(["production"])
  sensitive  = true
}

resource "vercel_project_environment_variable" "stripe_webhook_secret_sandbox" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_WEBHOOK_SECRET"
  value      = data.google_secret_manager_secret_version.stripe_sandbox_webhook_secret[0].secret_data
  target     = local.sandbox_targets
  sensitive  = true
}

resource "vercel_project_environment_variable" "stripe_publishable_key_prod" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"
  value      = data.google_secret_manager_secret_version.stripe_prod_publishable_key[0].secret_data
  target     = toset(["production"])
}

resource "vercel_project_environment_variable" "stripe_publishable_key_sandbox" {
  count      = var.enable_stripe ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY"
  value      = data.google_secret_manager_secret_version.stripe_sandbox_publishable_key[0].secret_data
  target     = local.sandbox_targets
}

resource "vercel_project_environment_variable" "stripe_live_product_id" {
  count      = (var.enable_stripe && var.stripe_live_product_id != "") ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_LIVE_PRODUCT_ID"
  value      = var.stripe_live_product_id
  target     = toset(["production"])
}

resource "vercel_project_environment_variable" "stripe_sandbox_product_id" {
  count      = (var.enable_stripe && var.stripe_sandbox_product_id != "") ? 1 : 0
  project_id = local.project_id
  team_id    = local.team_id
  key        = "STRIPE_SANDBOX_PRODUCT_ID"
  value      = var.stripe_sandbox_product_id
  target     = local.sandbox_targets
}
