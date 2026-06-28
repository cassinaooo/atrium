# ── Production custom domain: atriumreader.com ───────────────────────────────
# Cloudflare is the registrar/DNS provider; the apex is canonical and www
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
