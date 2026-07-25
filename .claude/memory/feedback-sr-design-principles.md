---
name: sr-design-principles
description: "Owner's screen-reader/a11y design principles — the invariants behind the passage-screen SR spec; use them to resolve any SR case the spec doesn't cover"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: d2e855aa-0cba-4ba5-9f7f-d94b20c46d5a
---

The owner specs SR behavior as **invariants + one projection of them**, and expects unspecified cases to be resolved by the invariants — not by inventing new behavior. Stated principles (2026-07-09, passage-screen SR work):

1. **Wayfinding always**: the user must be able to see/infer where they are and where they're going at all times.
2. **Handoff clarity**: first-time users must understand they've reached content and *our TTS takes over* (SR never reads passage content — the TTS is miles better).
3. **One voice at a time**: never overlap TTS audio with SR speech. Achieved *by construction*, not coordination: **focus always pauses TTS**, so platform announcements happen in silence.
4. **Minimize actions/time-to-goal**: don't announce what the user can't interact with or what carries no meaningful information (colors, glyphs, separators, "paused" when the silence already says it).
5. **Don't announce the context-obvious** (e.g. the title again after the dialog name carried it).
6. **Orthogonality / small blast radius**: minimize edge cases and branching; make ONE system behavior serve multiple goals (focus-pauses covers no-overlap + inspect-in-place + announce-in-silence, with a single programmatic-focus carve-out).
7. **Prefer native platform behaviors** the user already knows — frame everything in terms of **focus**, because focus is the one primitive the platform bridges to every AT (TalkBack/VoiceOver/keyboard/switch). Bonus: it makes un-detectable "is a SR active?" unnecessary — gate on focus provenance (pointer vs. not), which IS observable.

**Why:** these principles are the decision procedure; the concrete behaviors are one projection. When a future change or unspecified case appears, derive the answer from these instead of adding a coordinated special case.

**How to apply:** before adding an SR behavior/branch, ask (a) can an existing platform mechanism (focus/labels/roles) produce this? (b) does it speak over TTS? (c) does it announce anything obvious or non-interactive? (d) does it add a state another mechanism must now coordinate with? See [[project-passage-sr-experience]] for the concrete spec that projects these.
