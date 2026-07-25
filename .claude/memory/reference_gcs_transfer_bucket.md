---
name: gcs-transfer-bucket
description: Standard GCS bucket and signing service account for sharing local files with the user via 1-hour signed URLs.
metadata: 
  node_type: memory
  type: reference
  originSessionId: 70b46724-f0c0-4b6d-845e-c0ea8cbaa0fc
---

Drop files in GCS bucket `vps-transfer-area` to share them with the user via signed URL.

- Upload: `gcloud storage cp <local> gs://vps-transfer-area/<remote>`
- Sign: `gcloud storage sign-url gs://vps-transfer-area/<remote> --duration=1h --impersonate-service-account=claude-vps@reader-app-496702.iam.gserviceaccount.com --region=us-central1`

The `--impersonate-service-account` is required because the active identity (`claude-vps@…`) can upload but lacks `storage.buckets.get`, so signing fails without impersonation. The region must be passed explicitly for the same reason — autodetect needs `buckets.get`.

Wrapped in `/upload-to-transfer` skill — prefer the skill over raw gcloud.

**Signed URLs are long and fragile — never retype or hand-edit them.** Paste the
`signed_url` output verbatim, inside a fenced code block. A single dropped/added
char in the `x-goog-signature` value yields "The request signature we calculated
does not match the signature you provided" on open. (Burned the user twice doing
exactly this.) If sharing an image, also display it inline via the Read tool so
they can see it regardless of any URL copy issue — re-`cp` it back from the bucket
if the local copy was already deleted.
