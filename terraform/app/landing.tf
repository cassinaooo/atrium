# ── Optional Static Landing Page Project ─────────────────────────────────────
# Serves `landing/` as an independent zero-JS Vercel project. Set
# `landing_origin` in tfvars once deployed so the main app proxies "/" here.
# See docs/landing-page-deploy.md.

resource "vercel_project" "landing" {
  count            = var.enable_landing ? 1 : 0
  name             = var.landing_project_name
  team_id          = var.vercel_team_id
  framework        = null
  root_directory   = "landing"
  output_directory = "."

  ignore_command = "git diff --quiet HEAD^ HEAD -- ."

  git_repository = {
    type              = "github"
    repo              = var.github_repo
    production_branch = "main"
  }

  vercel_authentication = {
    deployment_type = "only_preview_deployments"
  }
}
