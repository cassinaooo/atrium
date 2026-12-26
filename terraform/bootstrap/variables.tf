variable "gcp_project_id" {
  description = "GCP project ID hosting Atrium secrets, Vertex AI, and optional Cloud Run aligner"
  type        = string
}

variable "region" {
  description = "GCP region for buckets and resources"
  type        = string
  default     = "us-central1"
}

variable "terraform_sa_account_id" {
  description = "Account ID for the CI Terraform service account"
  type        = string
  default     = "terraform"
}

variable "runtime_sa_account_id" {
  description = "Account ID for the Atrium runtime service account (Vertex AI + Cloud Run)"
  type        = string
  default     = "atrium-runtime"
}

variable "app_tf_readable_secrets" {
  description = "Existing Secret Manager secret IDs that the Terraform CI SA may read and wire into Vercel"
  type        = set(string)
  default     = []
}

variable "enable_book_page_images_bucket" {
  description = "Create a public-read GCS bucket for rendered book page images and audio"
  type        = bool
  default     = false
}

variable "book_page_images_writer_sa" {
  description = "Optional service account email granted write access to the book-page-images bucket"
  type        = string
  default     = ""
}

variable "enable_aligner" {
  description = "Grant project/SA/secret IAM bindings required to deploy and run the Cloud Run aligner"
  type        = bool
  default     = false
}

variable "enable_aligner_sentry" {
  description = "Grant the aligner runtime SA secretAccessor on SENTRY_DSN"
  type        = bool
  default     = false
}

variable "aligner_supabase_secret_name" {
  description = "Secret Manager secret ID holding the Supabase service key read by the aligner"
  type        = string
  default     = "SUPABASE_SERVICE_KEY"
}
