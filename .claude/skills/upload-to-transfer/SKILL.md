---
name: upload-to-transfer
description: This skill should be used when the user asks to "upload a file to the transfer bucket", "share a file via GCS", "get a signed link", "upload to vps-transfer-area", or wants to share a local file via a temporary signed Google Cloud Storage URL. Uploads the file and returns a 1-hour signed link.
argument-hint: <local-file-path> [remote-filename]
allowed-tools: [Bash]
---

# Upload to Transfer

Upload a local file to the `vps-transfer-area` GCS bucket and return a signed URL valid for 1 hour.

## Arguments

`$ARGUMENTS` — expected as `<local-file-path> [remote-filename]`

- `local-file-path`: absolute or relative path to the file to upload (required)
- `remote-filename`: name to use in the bucket (optional, defaults to the basename of the local file)

## Steps

1. **Parse arguments** — extract local path and optional remote filename.

2. **Upload**:
   ```bash
   gcloud storage cp <local-file-path> gs://vps-transfer-area/<remote-filename>
   ```

3. **Sign**:
   ```bash
   gcloud storage sign-url gs://vps-transfer-area/<remote-filename> \
     --duration=1h \
     --impersonate-service-account=claude-vps@reader-app-496702.iam.gserviceaccount.com \
     --region=us-central1
   ```

4. **Return the `signed_url`** field from the output as a clickable link to the user.
   **Paste it verbatim, inside a fenced code block — never retype, reflow, or
   hand-edit it.** The URL is long and a single dropped/added character in the
   `x-goog-signature` value makes it fail to open with *"The request signature we
   calculated does not match the signature you provided."* If you're sharing an
   image, also display it inline with the Read tool so the user can see it even if
   their copy of the URL gets mangled (re-`cp` the file back from the bucket first
   if the local copy is already gone).

## Notes

- Signed URLs expire after **1 hour**.
- The service account is `claude-vps@reader-app-496702.iam.gserviceaccount.com`.
- Files are not deleted automatically — they persist in the bucket.
- Uploading a file with the same remote name overwrites the previous one silently.

## See also

- `/screenshot`, `/adhoc-ui-screenshot` — the most common producers of files this skill ships.
- `/interpret-screenshot-with-gemini` — for image sharing where the user only wants a description, route through Gemini instead of uploading + opening.

**Typical chain:** `/screenshot` → `/upload-to-transfer` → user gets a clickable signed link.
