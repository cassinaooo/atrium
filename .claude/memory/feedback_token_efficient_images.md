---
name: token-efficient-images
description: "For UI screenshots that feed into a model, render at lower DPR/resolution and delegate visual interpretation to Gemini instead of loading PNGs into Claude context."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: 70b46724-f0c0-4b6d-845e-c0ea8cbaa0fc
---

For UI screenshots that will be consumed by a model, prefer fewer pixels and delegate visual interpretation to Gemini when only a text answer is needed.

**Why:** User asked twice in the same session for token-efficient image handling: "render a half resolution or even lower to save some tokens" and "delegate that to gemini using ... instead of loading the images into your context". The screenshot skill now defaults to `deviceScaleFactor: 0.5` (442×552 at Fold 6 viewport), and `/interpret-screenshot-with-gemini` exists specifically to keep PNGs out of Claude vision tokens.

**How to apply:**
- Default new Playwright contexts to `deviceScaleFactor: 0.5` unless visual fidelity matters.
- When you'd otherwise Read a PNG just to describe its contents, route through `/interpret-screenshot-with-gemini` instead. See [[reference_vertex_ai_gemini]] for the endpoint.
- Only load images into your own context when you genuinely need to *reason* about visual layout, not just *describe* it.
