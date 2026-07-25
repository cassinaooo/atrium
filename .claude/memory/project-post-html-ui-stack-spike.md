---
name: project-post-html-ui-stack-spike
description: "Research conclusion (Phase 1 only) on moving the reader-app UI off the browser DOM onto a direct-pixel renderer (canvas/CanvasKit/Flutter). Spike SHELVED before any code. Read before re-opening this question."
metadata:
  node_type: memory
  type: project
---

A spike (`spike/post-html-ui-stack`, never created) explored replacing the
browser-as-UI-platform with a direct-pixel renderer (canvas/WebGL/CanvasKit/
Flutter), anchored on rebuilding the Snippet+TTS screen. Goals scored: (1) UI
fluidness, (2) minimize platform-specific code / pixel-identical cross-platform,
(3) fast integrated UI tests. **Phase 1 research was completed; the user SHELVED
it on 2026-06-08 before Phase 2 — no prototype was built.** Don't redo the
research; the conclusions below are the payoff.

**The decisive finding — a renderer swap does NOT fix our actual pains.** On the
web, **audio is orthogonal to the render layer**: DOM→canvas/Flutter-Web/Pixi all
call the SAME browser primitives (`<audio>` + MSE/ManagedMediaSource + MediaSession
+ the "audible-audio-exempts-page-from-freezing" rule). So our worst pain — iOS
background-audio drops + the gapless/MSE battle (see [[audio-player]]) — is
unchanged by ANY web renderer. **Only leaving the browser (native) changes the
audio story**: native `AVAudioSession .playback` + `UIBackgroundModes:audio` +
`MPNowPlayingInfoCenter` (iOS) / `MediaSession` (Android) give a declared
background mode + real lock-screen control. That native audio gain is **identical**
across Flutter-native / React-Native / Capacitor, and so are the iOS shipping
requirements — the ONLY thing differing between them is UI-rewrite cost.

**The fluidity reference (taotajima.jp)** is a normal DOM page with ONE Three.js
fragment-shader quad for image transitions + custom inertial scroll-jacking (GSAP).
Its "buttery" feel = motion design + targeted WebGL + inertial easing, **not** a
whole-UI pixel renderer. Implies the fluid feel is reachable on the current
Next.js stack with a focused WebGL/Lenis/GSAP layer — no renderer swap needed.

**Candidate verdicts (scored against the 3 goals):**
- **Flutter** — the ONLY production-grade direct-pixel option. Wins goal (3) big:
  headless `flutter test`/`integration_test` assert on render state in ms (beats
  Playwright-on-DOM). Pixel-identical (goal 2). Native path is where audio is
  actually fixed (just_audio/audio_service). BUT Flutter **Web's** audio is its
  weak spot (HTML5 audio, no gapless guarantee — you'd re-implement our MSE engine
  in Dart) and mobile-web long-text scroll sits on open jank bug flutter#176249.
  Migration = full rewrite ~3–6 person-months; Dart ramp 1–3 wks. **Top pick IF
  committing to a direct-pixel rewrite.**
- **Capacitor (or Tauri) wrapping the EXISTING app** — **cheapest fix for the real
  pains.** Keep the React codebase, add a native media-session plugin
  (`@jofr/capacitor-media-session`, MIT) → real lock-screen/background audio. ~days
  to a TestFlight build. **Top pick IF the goal is "fix audio + jank," not "prove
  pixels-direct."** Risk: App Review 4.2 "just a website" — but real native
  background audio + native shell + offline defeats it.
- **Pixi.js v8 / raw CanvasKit / Three.js / regl** — NO. Renderers, not UI
  toolkits: you hand-rebuild text layout, markdown rich-text, scroll physics,
  selection, IME, a11y — exactly what a text reader needs and the DOM gives free.
  Web-only, and UI tests degrade to slow pixel-diff / bespoke `window.__test` hooks.
- **React Native Web** — renders **DOM on web** (fails the "pixels-direct" premise);
  not pixel-identical native↔web. Strong NATIVE audio (react-native-track-player);
  on web it falls back to our current HTML5+MediaSession. Full rewrite.
- **Lynx (ByteDance)** — too new (~1yr, React-17-era API), web is 2nd-class (no
  `window`/`document`), no off-the-shelf audio/MediaSession. Don't go there yet;
  re-evaluate 2027.
- **Rust GPU-UI (Bevy/egui/Makepad/Xilem-Vello/Dioxus-Blitz)** — pre-1.0 to
  research-grade; 9–18 pm + 2–4 mo/eng Rust ramp; audio HARDER (unstable
  wasm-bindgen MediaSession). Watch Vello/Xilem + Dioxus-Blitz for 2026-27. Not
  responsible for a product now.

**iOS shipping reality (2025-26), since it gates every native path:** $99/yr Apple
Developer Program (go Individual, no D-U-N-S wait); **no Mac needed** (Codemagic/EAS
cloud-build + automated signing); App Review is **hours now, not weeks**; TestFlight
internal = 100 testers, no review, instant device installs. **This VM is Linux** →
can build Flutter **web** + Flutter **Android** native here, but **NOT iOS native**
(needs macOS/cloud-Mac + Apple account).

**If reopened:** decide FIRST whether the goal is "prove a direct-pixel cross-
platform rewrite is worth it" (→ prototype in Flutter, web-first; the Snippet+TTS
screen is the right crucible since it stresses both Flutter-Web's audio weakness
and scroll smoothness at once) OR "just kill the iOS audio drops + jank" (→
Capacitor-wrap the existing app + a WebGL/inertial-scroll polish layer; far cheaper,
keeps our fast Playwright tests). Confirmed decisions from this session if resumed:
real Gemini TTS (not mocked), `/prototype` subdir on the spike branch.
Relates to [[audio-player]], [[vertex-tts]], [[project-snippets]], [[form-factor-fold6]], [[project_pwa_state]].
