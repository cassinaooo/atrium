#!/usr/bin/env bash
# Send an image to Vertex AI Gemini 2.5 Flash with a prompt; print the text answer.
# Usage: interpret.sh <image-path> [prompt]

set -euo pipefail

IMAGE="${1:-}"
PROMPT="${2:-Describe this screenshot in detail.}"

if [ -z "$IMAGE" ] || [ ! -f "$IMAGE" ]; then
  echo "Usage: $(basename "$0") <image-path> [prompt]" >&2
  exit 1
fi

case "${IMAGE,,}" in
  *.jpg|*.jpeg) MIME="image/jpeg" ;;
  *.webp)       MIME="image/webp" ;;
  *.gif)        MIME="image/gif"  ;;
  *)            MIME="image/png"  ;;
esac

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

# base64 -w0 emits no line breaks; tr strips any stray newline at EOF.
base64 -w0 "$IMAGE" | tr -d '\n' > "$TMP/b64.txt"

jq -n --rawfile b64 "$TMP/b64.txt" --arg prompt "$PROMPT" --arg mime "$MIME" '{
  contents: [{
    role: "user",
    parts: [
      { inlineData: { mimeType: $mime, data: $b64 } },
      { text: $prompt }
    ]
  }]
}' > "$TMP/payload.json"

TOKEN=$(gcloud auth print-access-token)

RESPONSE=$(curl -sS -X POST \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  "https://us-central1-aiplatform.googleapis.com/v1/projects/reader-app-496702/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent" \
  --data-binary "@$TMP/payload.json")

if echo "$RESPONSE" | jq -e '.error' >/dev/null 2>&1; then
  echo "Gemini API error:" >&2
  echo "$RESPONSE" | jq '.error' >&2
  exit 1
fi

echo "$RESPONSE" | jq -r '.candidates[0].content.parts[0].text'
