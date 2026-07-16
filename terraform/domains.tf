# ── Production custom domain: atriumreader.com ───────────────────────────────
# All domains are registered at GoDaddy; Cloudflare hosts DNS only (GoDaddy
# delegates via nameservers). The apex is canonical and www
# 308-redirects to it. Per Vercel's guidance we run Cloudflare DNS-ONLY (proxy
# OFF / grey cloud) so Vercel's edge terminates TLS and can provision the
# Let's Encrypt cert — proxying breaks cert issuance and Vercel's firewall
# visibility. The DNS record values below are the exact ones Vercel returned
# from `GET /v6/domains/<d>/config` for this project (rank-1 anycast set).
#
# These resources were first created out-of-band (Vercel API + Cloudflare API)
# and are ADOPTED into state via the `import` blocks at the bottom — the first
# CI apply imports rather than recreates. The two pre-existing records we do NOT
# manage here (`_domainconnect` GoDaddy, `_dmarc` email) are left untouched.

# ── Vercel: attach domains to the production project ──────────────────────────

resource "vercel_project_domain" "apex" {
  project_id = vercel_project.reader_app.id
  team_id    = var.vercel_team_id
  domain     = "atriumreader.com"
}

resource "vercel_project_domain" "www" {
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "www.atriumreader.com"
  redirect             = "atriumreader.com"
  redirect_status_code = 308
}

# ── Cloudflare: DNS records pointing at Vercel (proxy OFF) ────────────────────

# Apex A records — Vercel's current anycast pair. ttl = 1 means "auto".
resource "cloudflare_dns_record" "apex_a1" {
  zone_id = var.cloudflare_zone_id
  name    = "atriumreader.com"
  type    = "A"
  content = "216.198.79.1"
  ttl     = 1
  proxied = false
}

resource "cloudflare_dns_record" "apex_a2" {
  zone_id = var.cloudflare_zone_id
  name    = "atriumreader.com"
  type    = "A"
  content = "64.29.17.1"
  ttl     = 1
  proxied = false
}

# www → Vercel (project-specific CNAME target). www only redirects to the apex,
# but it must still resolve to Vercel for the redirect + its own cert.
resource "cloudflare_dns_record" "www_cname" {
  zone_id = var.cloudflare_zone_id
  name    = "www.atriumreader.com"
  type    = "CNAME"
  content = "7ff2a9a802554ee6.vercel-dns-017.com"
  ttl     = 1
  proxied = false
}

# ── Adopt the already-live resources (no recreate on first apply) ─────────────

import {
  to = vercel_project_domain.apex
  id = "${var.vercel_team_id}/${vercel_project.reader_app.id}/atriumreader.com"
}

import {
  to = vercel_project_domain.www
  id = "${var.vercel_team_id}/${vercel_project.reader_app.id}/www.atriumreader.com"
}

import {
  to = cloudflare_dns_record.apex_a1
  id = "${var.cloudflare_zone_id}/ee3bd2284e25f8082abaae4d297bb347"
}

import {
  to = cloudflare_dns_record.apex_a2
  id = "${var.cloudflare_zone_id}/9a75411e511473e34dc3c5e371fcc32c"
}

import {
  to = cloudflare_dns_record.www_cname
  id = "${var.cloudflare_zone_id}/a3ccc0104ae656b28adb701a9c470621"
}

# ── Alias domains: atrm.app + atriumreader.app ───────────────────────────────
# Both 308-redirect (apex and www) to the canonical atriumreader.com. GoDaddy
# registrar → Cloudflare DNS (zones managed here; created out-of-band
# 2026-07-16 and adopted via the import blocks below). Records are CNAMEs even
# at the apex — Cloudflare flattens apex CNAMEs automatically — pointing at the
# project CNAME target Vercel recommends (rank-1 from /v6/domains/<d>/config).
# .app is an HSTS-preloaded TLD (HTTPS-only), satisfied by Vercel's certs.

# ── Zones ──────────────────────────────────────────────────────────────────────

resource "cloudflare_zone" "atriumreader_com" {
  account = { id = var.cloudflare_account_id }
  name    = "atriumreader.com"
  type    = "full"
}

resource "cloudflare_zone" "atrm_app" {
  account = { id = var.cloudflare_account_id }
  name    = "atrm.app"
  type    = "full"
}

resource "cloudflare_zone" "atriumreader_app" {
  account = { id = var.cloudflare_account_id }
  name    = "atriumreader.app"
  type    = "full"
}

# ── Vercel: attach alias domains with 308 redirects ──────────────────────────

resource "vercel_project_domain" "atrm_apex" {
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "atrm.app"
  redirect             = "atriumreader.com"
  redirect_status_code = 308
}

resource "vercel_project_domain" "atrm_www" {
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "www.atrm.app"
  redirect             = "atriumreader.com"
  redirect_status_code = 308
}

resource "vercel_project_domain" "atriumreader_app_apex" {
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "atriumreader.app"
  redirect             = "atriumreader.com"
  redirect_status_code = 308
}

resource "vercel_project_domain" "atriumreader_app_www" {
  project_id           = vercel_project.reader_app.id
  team_id              = var.vercel_team_id
  domain               = "www.atriumreader.app"
  redirect             = "atriumreader.com"
  redirect_status_code = 308
}

# ── Cloudflare: alias DNS records (proxy OFF) ─────────────────────────────────

resource "cloudflare_dns_record" "atrm_apex_cname" {
  zone_id = cloudflare_zone.atrm_app.id
  name    = "atrm.app"
  type    = "CNAME"
  content = "7ff2a9a802554ee6.vercel-dns-017.com"
  ttl     = 1
  proxied = false
}

resource "cloudflare_dns_record" "atrm_www_cname" {
  zone_id = cloudflare_zone.atrm_app.id
  name    = "www.atrm.app"
  type    = "CNAME"
  content = "7ff2a9a802554ee6.vercel-dns-017.com"
  ttl     = 1
  proxied = false
}

resource "cloudflare_dns_record" "atriumreader_app_apex_cname" {
  zone_id = cloudflare_zone.atriumreader_app.id
  name    = "atriumreader.app"
  type    = "CNAME"
  content = "7ff2a9a802554ee6.vercel-dns-017.com"
  ttl     = 1
  proxied = false
}

resource "cloudflare_dns_record" "atriumreader_app_www_cname" {
  zone_id = cloudflare_zone.atriumreader_app.id
  name    = "www.atriumreader.app"
  type    = "CNAME"
  content = "7ff2a9a802554ee6.vercel-dns-017.com"
  ttl     = 1
  proxied = false
}

# ── Adopt the already-live alias resources ────────────────────────────────────

import {
  to = cloudflare_zone.atriumreader_com
  id = var.cloudflare_zone_id
}

import {
  to = cloudflare_zone.atrm_app
  id = "83b613abd8aa07e3928e5944c3befc13"
}

import {
  to = cloudflare_zone.atriumreader_app
  id = "aa3e02da636cf0c77984a28c4f7f7a55"
}

import {
  to = vercel_project_domain.atrm_apex
  id = "${var.vercel_team_id}/${vercel_project.reader_app.id}/atrm.app"
}

import {
  to = vercel_project_domain.atrm_www
  id = "${var.vercel_team_id}/${vercel_project.reader_app.id}/www.atrm.app"
}

import {
  to = vercel_project_domain.atriumreader_app_apex
  id = "${var.vercel_team_id}/${vercel_project.reader_app.id}/atriumreader.app"
}

import {
  to = vercel_project_domain.atriumreader_app_www
  id = "${var.vercel_team_id}/${vercel_project.reader_app.id}/www.atriumreader.app"
}

import {
  to = cloudflare_dns_record.atrm_apex_cname
  id = "83b613abd8aa07e3928e5944c3befc13/d827bde2bd9fd3edf7629ed5539f315a"
}

import {
  to = cloudflare_dns_record.atrm_www_cname
  id = "83b613abd8aa07e3928e5944c3befc13/a14bd82b2985f93fa10006454e516b04"
}

import {
  to = cloudflare_dns_record.atriumreader_app_apex_cname
  id = "aa3e02da636cf0c77984a28c4f7f7a55/33f49e9fc5a211d438db595d55ef23da"
}

import {
  to = cloudflare_dns_record.atriumreader_app_www_cname
  id = "aa3e02da636cf0c77984a28c4f7f7a55/2f225311855a671a50f3bb9dd77be954"
}
