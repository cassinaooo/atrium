# Screen-reader validation — Orca session (2026-07-07)

A REAL screen-reader session against the production build (basePath `/app`),
run with **Orca** (AT-SPI, the same accessibility tree semantics TalkBack and
VoiceOver consume) on Chromium with `--force-renderer-accessibility`. Audio of
the session ships on the landing page (`landing/media/screenreader-demo.m4a`).
Reproduction: `docs/landing-page-deploy.md` + the transcript below is from
Orca's own debug log (`--debug-file`, `SPEECH OUTPUT` lines).

## What Orca announced, vs. the #181 accessibility-audit claims

| #181 claim | Orca said | Verdict |
|---|---|---|
| Skip link exists and is exposed | "Skip to content link." | ✅ |
| Semantic structure (landmarks/headings) | "Finished loading Atrium. Page has 3 landmarks, 1 heading, 6 unvisited links." | ✅ |
| Cards are labelled links | "Open passage: The porch test link." | ✅ |
| Opening a passage announces it (`role=status` live region) | "Reading: The porch test" | ✅ |
| Controls have names | "Play snippet audio push button." | ✅ |
| Playback state is spoken (MiniPlayer `aria-live`) | "rendering" → "reading aloud" → "paused" | ✅ |
| End-to-end: bring text in, press Listen, control by ear | The session reaches narration with no visual reliance | ✅ |

## Findings (new, from actually listening)

1. **Live-region chatter overlaps the narration's opening.** The player's
   state announcements ("rendering", "reading aloud") are spoken by the screen
   reader WHILE Atrium's narration is starting — the first words of the
   passage compete with UI status. Consider suppressing the transition
   announcements once audio is actually audible (the audio itself is the
   status), or a short `aria-live` debounce.
2. **First-launch prompts intercept the pointer, not the keyboard.** The
   notification explainer's scrim blocks clicks but focus/Enter still
   activates controls UNDER it (take 1 played audio through the scrim). For
   screen-reader users the modal should trap focus the way the reader overlay
   does (`useFocusTrap`).
3. Deferred as known: colour contrast (audit finding 6) — unchanged, still
   the reason the marketing claim stays scoped to screen readers.

## Status of the marketing claim

"Built to work with VoiceOver and TalkBack" — this session validates the
underlying semantics on the SAME accessibility tree; an on-device
TalkBack/VoiceOver pass remains the last confirmatory step (possible here if
the operator enables nested virtualization for an Android emulator).
