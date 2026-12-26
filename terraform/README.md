# Atrium Infrastructure (Terraform)

Atrium's infrastructure is organized into **two Terraform stacks** in this repo, separated along a **privilege boundary**:

| Stack | Who runs it | What it manages |
|---|---|---|
| [`bootstrap/`](bootstrap/) | Project owner (elevated GCP IAM creds) | GCP APIs (`aiplatform`, `secretmanager`), `app-tfstate` GCS bucket, Terraform CI service account (`terraform@`), Atrium runtime service account (`atrium-runtime@`) + Vertex AI IAM, narrow Secret Manager IAM grants (`secretAccessor` + `viewer`), and optional public book-assets GCS bucket. |
| [`app/`](app/) | GitHub Actions CI (`terraform.yml`) or owner | Vercel app & optional landing projects, Vercel environment variables, optional Cloudflare DNS & custom domains, and optional Cloud Run forced-alignment service + Artifact Registry. |

Keeping `bootstrap/` separate ensures the CI service account never holds project-level IAM admin while keeping **all** Atrium infrastructure in one repository.

---

## Deploying from scratch

### 1. Bootstrap GCP (optional — only needed for Vertex AI TTS/Refine, Cloud Run aligner, or GCP Secret Manager)

```bash
cd terraform/bootstrap
cp backend.hcl.example backend.hcl
cp terraform.tfvars.example terraform.tfvars
# Edit backend.hcl (your bootstrap tfstate bucket) and terraform.tfvars (your gcp_project_id)

terraform init -backend-config=backend.hcl
terraform apply
```

Upload secret values out-of-band to GCP Secret Manager (so values never enter Terraform state):

```bash
gcloud iam service-accounts keys create /tmp/runtime-key.json \
  --iam-account="$(terraform output -raw runtime_service_account_email)"
gcloud secrets versions add GOOGLE_APPLICATION_CREDENTIALS_JSON \
  --data-file=/tmp/runtime-key.json --project="$GCP_PROJECT_ID"
rm /tmp/runtime-key.json
```

### 2. Provision the App Stack

```bash
cd terraform/app
cp backend.hcl.example backend.hcl
cp terraform.tfvars.example terraform.tfvars
# Fill in Vercel, Supabase, Google OAuth, and any optional feature flags

terraform init -backend-config=backend.hcl
terraform plan
terraform apply
```

All optional integrations (`enable_vertex_tts`, `enable_aligner`, `enable_mcp`, `enable_push`, `enable_sentry`, `enable_stripe`, `enable_landing`, `enable_cloudflare_dns`) default to `false` so you can bootstrap incrementally.

---

## Migrating an Existing Split-Repo Deployment (Zero Downtime)

If you previously managed Atrium's GCP bootstrap resources in `claude-vps-operator/terraform/`:

1. **In `claude-vps-operator/terraform/`:** Copy `removed.tf.example` to `removed.tf` (requires Terraform `>= 1.7`; uses `removed { lifecycle { destroy = false } }` blocks so live GCP buckets, service accounts, and Secret Manager containers are detached without being destroyed — while `vps_terraform_key_access` is deliberately omitted so `terraform apply` actively **revokes** the VM SA's access to `GOOGLE_CREDENTIALS`). Run `terraform plan` + `terraform apply`, delete `removed.tf`, and confirm revocation:
   ```bash
   gcloud secrets get-iam-policy GOOGLE_CREDENTIALS --project=<PROJECT>
   ```
2. **In `terraform/bootstrap/`:** Import the detached live resources (and aligner project/SA/secret IAM grants if `enable_aligner = true`) into the new bootstrap state:
   ```bash
   terraform import google_storage_bucket.app_tfstate <PROJECT>-app-tfstate
   terraform import google_service_account.terraform projects/<PROJECT>/serviceAccounts/terraform@<PROJECT>.iam.gserviceaccount.com
   terraform import google_service_account.app_runtime projects/<PROJECT>/serviceAccounts/<RUNTIME_SA>@<PROJECT>.iam.gserviceaccount.com
   terraform import google_secret_manager_secret.terraform_sa_key projects/<PROJECT>/secrets/GOOGLE_CREDENTIALS
   terraform import google_secret_manager_secret.app_runtime_key projects/<PROJECT>/secrets/GOOGLE_APPLICATION_CREDENTIALS_JSON
   # (and book_page_images bucket + IAM bindings if enabled)
   terraform plan  # verify 0 destroys
   ```
3. **In `terraform/app/`:** Point `backend.hcl` at the existing `<PROJECT>-app-tfstate` bucket with `prefix = "terraform/state"`. **Before running `terraform.yml` against an existing production state**, set all matching GitHub repository variables (`TF_DISABLE_BILLING=false` if billing is active, `VERCEL_PROJECT_NAME`, `TF_CI_MANAGED_PREVIEWS=true`, `APP_DOMAIN`, `ALIAS_DOMAINS`, `SHORT_LINK_ORIGIN`, `LANDING_ORIGIN`, `VERCEL_CNAME_TARGET`, plus your `TF_ENABLE_*` flags) and verify `terraform plan` shows zero unintended replacements or env-var changes.
