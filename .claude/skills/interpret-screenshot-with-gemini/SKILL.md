---
name: interpret-screenshot-with-gemini
description: This skill should be used when the user asks to "interpret this screenshot", "describe what's in this image", "what does this screenshot show", "analyze this image", or any time you need to inspect the visual contents of a local image without spending Claude vision tokens. Delegates to Vertex AI Gemini 2.5 Flash and returns the text answer.
argument-hint: <image-path> [question]
allowed-tools: [Bash]
---

# Interpret Screenshot with Gemini

Offload image interpretation to **Vertex AI Gemini 2.5 Flash** instead of loading the image into Claude's context. Useful for inspecting Playwright screenshots, UI captures, or any local image when only the text answer is needed.

## Arguments

`$ARGUMENTS` — `<image-path> [question]`

- `image-path` (required): path to a local PNG, JPEG, WebP, or GIF.
- `question` (optional): what to ask about the image. Defaults to "Describe this screenshot in detail."

## Steps

1. **Do NOT use the Read tool on the image** — the whole point is to keep it out of context. If the user pasted a path, hand it straight to the script.

2. **Run the helper**:
   ```bash
   .claude/skills/interpret-screenshot-with-gemini/scripts/interpret.sh <image-path> "<question>"
   ```
   The script base64-encodes the image, posts it to the Vertex AI endpoint, and prints Gemini's text answer to stdout.

3. **Quote / summarize the script output** back to the user. Don't ask Claude to re-interpret what Gemini already said.

## Project / endpoint

Hardcoded to project `reader-app-496702`, region `us-central1`, model `gemini-2.5-flash`. Edit `scripts/interpret.sh` if those need to change.

## Auth

The script shells out to `gcloud auth print-access-token`. The active gcloud identity must have the `aiplatform.endpoints.predict` permission on the project (the `claude-vps` service account already does).

## Notes

- Large images are sent inline as base64 — keep input under a few MB. For very large captures, downsize first (e.g. take the screenshot with `SCALE=0.5`).
- Gemini errors (quota, invalid request) are printed to stderr and the script exits non-zero — surface those to the user verbatim.

## See also

- `/screenshot`, `/adhoc-ui-screenshot` — the typical sources of images for this skill.
- `/upload-to-transfer` — use when the user wants to *see* the PNG; use this skill when they only want to *know what's in it*.

**Typical chain:** `/adhoc-ui-screenshot` (produces N PNGs) → `/interpret-screenshot-with-gemini` per shot (quick text summary of each, no Claude vision tokens).
