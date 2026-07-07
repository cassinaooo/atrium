# ── Landing page: atriumreader.com apex ──────────────────────────────────────
#
# The landing page is a SEPARATE Vercel project (separate bundle — it never
# ships app JS, the app never ships it) deployed from `landing/` in this same
# repo. It has NO domain of its own: the reader-app project keeps
# atriumreader.com and its next.config.ts rewrites the apex ("/", /media/*,
# /robots.txt) to this project's stable production URL, and 308s legacy
# pre-/app paths (incl. the AUTH_REDIRECT_PROXY_URL OAuth callback) into /app.
# See docs/landing-page-deploy.md for the full routing map.
#
# Operator bootstrap (one-time):
#   cd terraform && terraform apply        # creates the project
#   # first deploy happens on the next push touching landing/ (or trigger one
#   # by re-running the ignore_command check from the Vercel dashboard)
resource "vercel_project" "landing" {
  name    = "atrium-landing"
  team_id = var.vercel_team_id
  # No framework: plain static files served from the project root directory.
  framework        = null
  root_directory   = "landing"
  output_directory = "."

  # Only build when the landing actually changed — everything else in the
  # monorepo (app code, docs, tests) skips this project entirely.
  ignore_command = "git diff --quiet HEAD^ HEAD -- ."

  git_repository = {
    type              = "github"
    repo              = "cassinaooo/reader-app"
    production_branch = "main"
  }

  # The apex must be publicly reachable: the reader-app rewrite proxies
  # anonymous traffic here, so deployment protection stays OFF for production.
  # (Preview deployments of the landing keep the team default protection.)
  vercel_authentication = {
    deployment_type = "only_preview_deployments"
  }
}
