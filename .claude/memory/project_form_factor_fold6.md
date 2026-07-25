---
name: form-factor-fold6
description: "The reader app's primary form factor is the Galaxy Z Fold 6 unfolded inner display, portrait — use this viewport for any UI screenshots or layout testing."
metadata: 
  node_type: memory
  type: project
  originSessionId: 70b46724-f0c0-4b6d-845e-c0ea8cbaa0fc
---

Reader app's primary form factor is the **Galaxy Z Fold 6 unfolded inner display, portrait**: 884×1104 CSS px, `isMobile: true`, `hasTouch: true`. Desktop captures don't reflect what the user sees.

**Why:** User explicitly said "The app will primarily be used on mobile on a Fold 6" while configuring the screenshot defaults. This is a product decision, not a code convention — it should drive any new Playwright config, ad-hoc test scripts, and any design judgment about layout breakpoints.

**How to apply:**
- Default any new Playwright `newContext` calls to this viewport. The skill scripts (`/screenshot`, `/adhoc-ui-screenshot`) already do.
- When evaluating CSS/layout proposals, mentally render at 884 px wide before approving.
- Pair with [[feedback_token_efficient_images]]: this viewport at DPR 0.5 hits a sweet spot of "looks like real device" + low token cost.
