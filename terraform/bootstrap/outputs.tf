output "app_tfstate_bucket" {
  value       = google_storage_bucket.app_tfstate.name
  description = "GCS bucket holding remote state for terraform/app/"
}

output "terraform_service_account_email" {
  value       = google_service_account.terraform.email
  description = "CI service account email for GitHub Actions Terraform runs"
}

output "runtime_service_account_email" {
  value       = google_service_account.app_runtime.email
  description = "Runtime service account email for Vertex AI and Cloud Run aligner"
}

output "book_page_images_bucket" {
  value       = var.enable_book_page_images_bucket ? google_storage_bucket.book_page_images[0].name : null
  description = "Public GCS bucket for book page renders (null when disabled)"
}
