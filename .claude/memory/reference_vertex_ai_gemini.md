---
name: vertex-ai-gemini
description: "Vertex AI Gemini 2.5 Flash endpoint for delegating image interpretation, summarization, and other model work out of Claude's context."
metadata: 
  node_type: memory
  type: reference
  originSessionId: 70b46724-f0c0-4b6d-845e-c0ea8cbaa0fc
---

Vertex AI Gemini 2.5 Flash is available for offloading vision/text work:

- Project: `reader-app-496702`
- Region: `us-central1`
- Model: `gemini-2.5-flash`
- Endpoint: `https://us-central1-aiplatform.googleapis.com/v1/projects/reader-app-496702/locations/us-central1/publishers/google/models/gemini-2.5-flash:generateContent`
- Auth: `gcloud auth print-access-token` (active service account already has `aiplatform.endpoints.predict`).

Primary use case: image interpretation that doesn't need Claude's own visual reasoning — see [[feedback_token_efficient_images]]. Wrapped in `/interpret-screenshot-with-gemini` skill.

Same auth path can be used for text-only Gemini calls if needed; the skill script accepts any image+prompt pair, and adapting it for text-only is trivial.
