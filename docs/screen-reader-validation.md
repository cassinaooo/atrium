# Screen-reader validation — Orca session (2026-07-07)

A REAL screen-reader session against the production build (basePath `/app`),
run with **Orca** (AT-SPI, the same accessibility tree semantics TalkBack and
VoiceOver consume) on Chromium with `--force-renderer-accessibility`. Audio of
the session ships on the landing page (`landing/media/screenreader-demo.mp4`).
Reproduction: `docs/landing-page-deploy.md` + the transcript below is from
Orca's own debug log (`--debug-file`, `SPEECH OUTPUT` lines).

## What Orca announced, vs. the #181 accessibility-audit claims

| #181 claim | Orca said | Verdict |
|---|---|---|
| Skip link exists and is exposed | "Skip to content link." | ✅ |
| Semantic structure (landmarks/headings) | "Finished loading Atrium. Page has 3 landmarks, 1 heading, 6 unvisited links." | ✅ |
| Cards are labelled links | "Open passage: The porch test link." | ✅ (PR #191 later renamed this to the single-stop readout "Passage: {title}. {N} minute listen." and hid the on-card play/menu from AT — see accessibility-audit.md finding #4) |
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

## Round 2 — fixes shipped and re-validated (takes 7–9)

The two findings above became app changes, and two MORE surfaced by listening:

3. **The karaoke highlight echoed into the screen reader** — every sentence the
   app lit up was re-announced over the narration. Fixed: `aria-live="off"` on
   the rendered passage container (text stays fully readable by SR navigation;
   only auto-announced churn is suppressed).
4. **`mini-status`'s `aria-label` ticked with the position readout** — screen
   readers announced the churn ("five seconds ago…"). Fixed: the label is the
   static track title; the position lives in the scrubber's `aria-valuetext`.

Re-validated (take 9, Moby-Dick, transcription-checked): **no screen-reader
speech over the narration** — announcements land before playback or in pauses.
External rating of the take as a demo of "screen reader announces, then the
app reads": 9/10.

## Round 3 — gaps 1–3 closed (2026-07-08)

5. **The handoff run-on** (finding: `docs/screen-reader-experience.md` gap 1)
   came from focusing the overlay container — Orca read its entire contents.
   Fixed: focus lands on the **Listen** button (visible-text name, one Enter
   from narration) inside a dialog named "Reading {title}", plus one concise
   live region. Session now announces: "Reading Moby-Dick dialog. Listen push
   button. Reading Moby-Dick."
6. **Structure chatter over the narration** had two real causes, both fixed:
   the app re-committed the active paragraph's innerHTML on the highlight
   flip (byte-identical, but the children-changed events made Orca drop its
   locus and narrate "banner… User menu…" — fixed by isolating the paragraph
   body in a memoized `ParagraphBody`, verified zero passage mutations at
   playback start), and Orca's **SayAll-on-load** default was reading the
   whole page in the background (disabled in the session env; an Orca
   preference, not an app bug). The retake runner's cleanliness gate now
   counts actual speechd traffic (`SPEECH DISPATCHER: Speaking`), which the
   original `SPEECH OUTPUT`-only gate was blind to, waits for true silence on
   the pulse monitor before pressing Listen, and asserts the narration
   actually plays.
7. **The explainer focus hole** (finding 2 above): `useFocusTrap` grew a
   `strict` mode — a `focusin` guard pulls escaped focus back into the dialog
   (notification explainer + install prompt), with a trap stack so nested
   modals don't fight. Regression-tested in `notification-prompt.spec.ts`.

Re-validated (2026-07-08 session, transcription-verified): zero speech over
the narration, clean one-utterance handoff, external rating **10/10**.

## Status of the marketing claim

"Built to work with VoiceOver and TalkBack" — this session validates the
underlying semantics on the SAME accessibility tree; an on-device
TalkBack/VoiceOver pass remains the last confirmatory step (possible here if
the operator enables nested virtualization for an Android emulator).
