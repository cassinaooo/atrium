# ── Optional Custom Domain & Cloudflare DNS ──────────────────────────────────
# Runs Cloudflare DNS-only (proxied = false) so Vercel's edge terminates TLS
# and provisions Let's Encrypt certificates cleanly.

locals {
  has_domain = var.app_domain != ""
  manage_dns = local.has_domain && var.enable_cloudflare_dns
}

# ── Vercel Domains ───────────────────────────────────────────────────────────

resource "vercel_project_domain" "apex" {
  count      = local.has_domain ? 1 : 0
  project_id = vercel_project.reader_app.id
  team_id    = var.vercel_team_id
  domain     = var.app_domain
}

resource "vercel_project_domain" "www" {
  count                = local.has_domain ? 1 : 0
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "www.${var.app_domain}"
  redirect             = var.app_domain
  redirect_status_code = 308
}

resource "vercel_project_domain" "alias_apex" {
  for_each             = local.has_domain ? var.alias_domains : toset([])
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = each.value
  redirect             = var.app_domain
  redirect_status_code = 308
}

resource "vercel_project_domain" "alias_www" {
  for_each             = local.has_domain ? var.alias_domains : toset([])
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "www.${each.value}"
  redirect             = var.app_domain
  redirect_status_code = 308
}

# ── Cloudflare DNS Records (DNS-only / grey cloud) ───────────────────────────

resource "cloudflare_dns_record" "apex_a" {
  for_each = local.manage_dns ? toset(var.vercel_apex_ips) : toset([])
  zone_id  = var.cloudflare_zone_id
  name     = var.app_domain
  type     = "A"
  content  = each.value
  ttl      = 1
  proxied  = false
}

resource "cloudflare_dns_record" "www_cname" {
  count   = local.manage_dns ? 1 : 0
  zone_id = var.cloudflare_zone_id
  name    = "www.${var.app_domain}"
  type    = "CNAME"
  content = var.vercel_cname_target
  ttl     = 1
  proxied = false
}

resource "cloudflare_zone" "alias" {
  for_each = local.manage_dns ? var.alias_domains : toset([])
  account  = { id = var.cloudflare_account_id }
  name     = each.value
  type     = "full"
}

resource "cloudflare_dns_record" "alias_apex_cname" {
  for_each = local.manage_dns ? var.alias_domains : toset([])
  zone_id  = cloudflare_zone.alias[each.value].id
  name     = each.value
  type     = "CNAME"
  content  = var.vercel_cname_target
  ttl      = 1
  proxied  = false
}

resource "cloudflare_dns_record" "alias_www_cname" {
  for_each = local.manage_dns ? var.alias_domains : toset([])
  zone_id  = cloudflare_zone.alias[each.value].id
  name     = "www.${each.value}"
  type     = "CNAME"
  content  = var.vercel_cname_target
  ttl      = 1
  proxied  = false
}
