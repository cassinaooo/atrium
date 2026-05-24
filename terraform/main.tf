terraform {
  required_providers {
    vercel = {
      source  = "vercel/vercel"
      version = "~> 2.0"
    }
  }

  backend "gcs" {
    bucket = "reader-app-496702-app-tfstate"
    prefix = "terraform/state"
  }
}

provider "vercel" {
  api_token = var.vercel_api_token
  team      = var.vercel_team_id
}

# Import existing project: terraform import vercel_project.reader_app team_ZUV9snRPvaIUeUq4CEKD90LD/prj_7ktBJl0clYpOFG712ctxuuqor4Ek
resource "vercel_project" "reader_app" {
  name      = "reader-app"
  team_id   = var.vercel_team_id
  framework = "nextjs"

  # Omitting ignore_command = "Automatic" in the Vercel UI.
  # Set to a shell expression here if you ever need to skip builds conditionally.

  git_repository = {
    type              = "github"
    repo              = "cassinaooo/reader-app"
    production_branch = "main"
  }
}
