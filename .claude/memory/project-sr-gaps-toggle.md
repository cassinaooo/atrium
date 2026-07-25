---
name: project-sr-gaps-toggle
description: "Settings→Accessibility \"Screen reader gaps\" toggle gates the inter-paragraph TTS silence; default OFF; changed prior always-on behavior"
metadata: 
  node_type: memory
  type: project
  originSessionId: 8d524d40-206d-42e0-bbed-0c13a0144a8b
---

PR #219 (branch `feature/accessibility-sr-gaps`): new Settings **ACCESSIBILITY**
section (between Display and Features), mirroring the Features section layout —
one on-device toggle **"Screen reader gaps"**, description "Adds a small silent
gap between paragraphs when reading aloud to minimize overlap with accessibility
applications". **Default OFF.**

- On-device flag: `src/lib/sr-gaps-flag.ts` (localStorage `sr-gaps.enabled`,
  default OFF, `SR_GAPS_FLAG_CHANGED_EVENT`) — mirror of [[project-links-feature-flag]]
  (`links-flag.ts`). Component `src/components/AccessibilitySettings.tsx` mirrors
  `FeatureSettings.tsx`; testids `settings-section-accessibility` /
  `accessibility-toggle-sr-gaps` / `accessibility-type-sr-gaps`.
- Gates the inter-paragraph HOLD (the `sr-hold.m4a` encoded-silence pad in
  [[project-audio-player]] / audio-engine.ts). New seam `AudioEngine.setHold(url|null)`.
  `PlayerProvider` creates the engine with `holdUrl` only when the flag is on, and
  flips it live via `setHold()` on the flag-changed/`storage` events (no reload).
- **BEHAVIOR CHANGE:** the hold was ALWAYS-ON before; default-OFF removes the
  inter-paragraph pad by default (owner-approved). The hold also helped keep
  Android background audio alive across boundaries — so this is a real default
  change. **Scope:** only the inter-paragraph PAD is gated; the separate pre-start
  **SR lead-in beat** (`leadInMs`, sr-reading.ts) is UNTOUCHED — still fires on
  every user-triggered start. See [[project-passage-sr-experience]].
- The `passage-sr.spec.ts` suite enables the flag in `beforeEach` (addInitScript
  localStorage) so its "inter-paragraph hold" assertion still exercises the pad.
  `player-queue.spec.ts` does NOT depend on the pad (uses goTo + duration>0) so it
  was left OFF/default.
