# The screen-reader experience: ideal vs. current

The owner's question after the Orca demo rounds: *what would the ideal
experience for these customers be, and how far are we from it?* Both
transcripts below are real artifacts — "current" is Orca's own dispatch log
from the latest validated session (2026-07-08, prod build with gaps 1–3
fixed); "ideal" is the design target.

## The ideal transcript (design target)

A blind user opens Atrium, finds a passage, and listens. Every utterance is
short, nothing repeats, and once the app is reading, the only voice is the
narration:

```
SR:  Atrium.
SR:  Collection. List, 2 items.
SR:  Moby-Dick, link. 1 minute listen.
     [Enter]
SR:  Reading Moby-Dick. Play, button.
     [Enter]
App: "Call me Ishmael. Some years ago …"        ← the ONLY voice from here
     [user pauses]
SR:  Paused.
     [user explores controls — announced between utterances, in silence]
SR:  Next paragraph, button.
```

Principles: the screen reader narrates **structure and state, in silence**;
the app owns the audio while playing; the handoff is a single short
announcement, finished BEFORE audio starts; position/state are queryable
(scrubber `aria-valuetext`) rather than broadcast.

## The current transcript (verbatim, final session)

> Note: the card label below ("Open passage: Moby-Dick") is the state at the time of
> this session. PR #191 (a later TalkBack UX walkthrough) made each card a single
> screen-reader stop named "Passage: {title}. {N} minute listen." — see
> accessibility-audit.md finding #4.

```
SR:  Google Chrome for Testing frame.
SR:  Address and search bar autocomplete localhost:3211/app.
SR:  Atrium document web.
SR:  Finished loading Atrium.
SR:  Page has 3 landmarks, 1 heading, 8 unvisited links.
SR:  Skip to content link.
SR:  Loading.  Please wait.
SR:  Open passage: Moby-Dick link.
     [Enter]
SR:  Reading Moby-Dick dialog. Listen push button. Reading Moby-Dick.
     [Enter]
SR:  rendering                                   ← spoken in the load silence
App: "Call me Ishmael. Some years ago …"        ← clean through the fade-out
```

External rating of the recorded end-to-end session: **10/10** ("the
transition from synthetic speech to the human narrator is seamless").

## How far are we?

**Working, validated end-to-end:** the journey is fully navigable by ear —
labelled cards, one concise handoff, a named Listen control focused and one
Enter from narration, and **zero speech over the narration** (verified by
transcription of the recorded session, and by the retake runner's
speechd-traffic gate). State still announces in silence ("rendering",
"paused", errors).

**Formerly-ranked gaps — all three closed (2026-07-08):**

1. **Announcement redundancy at the handoff — FIXED.** The run-on came from
   focus landing on the dialog *container*, which made Orca read its entire
   contents ("PassageMoby-Dick 1 min listen◦"). The overlay now lands focus
   directly on the **Listen** button (named by its visible text, one Enter
   from narration) inside a dialog named "Reading {title}", with one concise
   live region confirming the passage. The handoff is now
   "Reading Moby-Dick dialog. Listen, button. Reading Moby-Dick." — short
   utterances, no run-on, no metadata dump.
2. **Speech over the narration — TWO real causes found and FIXED.** Neither
   was the hypothesized "queue tail vs. Play press":
   - **The app churned the passage DOM at playback start.** React re-committed
     the active paragraph's `dangerouslySetInnerHTML` when its `data-active`
     flag flipped — a byte-identical subtree replace, invisible on screen, but
     the children-changed events made Orca drop its locus of focus and narrate
     page structure ("banner… User menu…") over the narration. Fixed by
     isolating the paragraph body in its own memoized component
     (`ParagraphBody`), so highlight state can never touch the passage DOM.
     Verified: zero passage mutations at playback start (MutationObserver).
   - **Orca's SayAll-on-load preference** starts reading the whole page when a
     document loads and keeps walking it in the background — straight over the
     narration. That is Orca's default configuration, not an app bug; the
     session environment disables it (`sayAllOnLoad`), and real SR users have
     it configured to taste. The residual espeak queue pacing is handled the
     way real users do (Ctrl = shush), and the recorder now gates on actual
     speechd traffic, not just Orca's dispatch log.
3. **First-launch prompts and keyboard focus — FIXED.** `useFocusTrap` grew a
   `strict` mode (used by the notification explainer + install prompt): focus
   landing outside the dialog is pulled back in via a `focusin` guard, so
   programmatic/AT focus can no longer activate controls under the scrim.
   Nested traps coordinate through a stack (topmost enforces). Regression
   tests: `reading-view.spec.ts` (the "Instant passage overlay" describe —
   handoff) + `notifications.spec.ts` (strict trap).

**Remaining, beyond screen readers:** a transient "paused" announcement can
slip in during track load (the state blips paused→playing; benign but worth a
debounce someday); contrast (audit finding 6) still sub-AA — the marketing
claim stays scoped to VoiceOver/TalkBack semantics; and a true on-device
TalkBack pass remains the last confirmatory step (operator: nested
virtualization → Android emulator).

**Net:** the ideal transcript — structure and state announced in silence, one
short handoff, then the app is the only voice — is what the recorded session
now actually sounds like.

## Passage screen v2 (PR #191, from the 2nd TalkBack walkthrough)

The model above was superseded for the PASSAGE screen by a focus-driven design
(owner-validated; principles in memory `sr-design-principles`):

- The SR **never reads passage content** — our TTS owns the content. Each
  paragraph's accessible surface is a **role-less SHADOW `<p>`** (device round
  7 — see below) holding ONLY the label, in **three tiers that get terser as the
  session goes on** (minimize time-to-goal once the shape is taught, `labelTier`):
  the 1st announcement is "Paragraph {i} of {n}", the 2nd "{i} of {n}", and every
  one after that just "{i}". `announceCount` (distinct paragraphs announced this
  session) drives the tier and only rises on a PROGRAMMATIC focus of a new
  paragraph (focus-on-play / re-anchor / cursor-follow) — TalkBack swipes fire no
  DOM event, so during pure paused-swiping the tier can't advance per-swipe; it
  advances with the cursor-follow tick while playing (the reading-ahead-while-
  listening flow). The real, visual paragraph is fully aria-hidden and pointer-only.
- **The shadow cheat (round 7).** Every role-bearing variant dragged platform
  chatter into the announcement: `role="button"` → "button, double tap to
  activate"; the `aria-roledescription` A/B (round 6, measured on device) →
  "paragraph" appended (word) or a *voiced space artifact* (blank — TalkBack
  passes the non-conformant `" "` through instead of ignoring it). Plain text
  has no role and no actionable state, so the platform appends **nothing**.
  The shadow stretches invisibly over its paragraph (`.sr-shadow`: inset 0,
  transparent text, `pointer-events:none`), which puts the a11y focus rect AND
  TalkBack's double-tap center on the paragraph itself.
- **Activation falls through**: TalkBack's double-tap on a role-less node
  INJECTS a real touch tap (round 8 — pointerType "touch", 0–1ms press; the
  round-4 mouse-typed ACTION_CLICK shape only applies to clickable targets) at
  the focused node's visible center; `pointer-events:none` on the shadow drops
  it onto the real paragraph, whose click routing recognizes the AT shape and
  **toggles** playback — one gesture, no consumed-pause dance. The
  discriminator is PRESS DURATION + up-proximity, never pointer type
  (isRealPointer: real ⟺ down→click ≥25ms AND the click follows a fresh
  pointerup; measured human fingers press 50–150ms, TalkBack 0–13ms). A real
  finger keeps sentence-level seek. No listener touches the shadow, so nothing
  ever marks it clickable. Two guards catch the injected tap when the
  paragraph's visible center sits under a fixed overlay: a document-level
  capture RESCUE re-routes an AT-shaped click that hit the docked player /
  masthead to the paragraph whose shadow rect contains the point, and the
  scrubber undoes a sub-25ms no-drag "grab" (scrub.at_tap) instead of seeking.
  (Round 7 removed pause-on-focus as "unreachable"; round 9's probe proved
  otherwise and it is REINSTATED — see the focus-sync bullet below. Boundary
  announcements land in the inter-paragraph hold either way.)
- On play, focus lands on the playing paragraph's shadow (Enter/Space there
  toggles); on pause it re-anchors there; and every AT ACTIVATION re-anchors
  at the gesture itself (round 9: the injected tap's pointerdown lands on the
  non-focusable real paragraph, which the browser answers by blurring the
  shadow to <body> — pause was masked by re-anchor-on-pause, but RESUME left
  a11y focus on the page root and TalkBack restarted navigation). While
  playing, the cursor FOLLOWS gapless auto-advance (owner round-4 call): the
  terse label ticks into the hold beat and swipe-right is always "next of
  what I hear".
- **TalkBack swipes produce NO DOM events — twice-verified (round 10).**
  Round 9 briefly claimed swipe focus-sync and reinstated pause-on-focus; the
  owner challenged it and the correlation check settled it: every
  paragraph-to-paragraph `focusin` in the probe coincides with a CLICK on the
  destination (our own activation anchors), never a bare swipe. Pause-on-focus
  is OUT for good; round-3's finding stands. What round 9 DID fix stands too:
  the overlay dialog carried `tabIndex={-1}` and collected transient focus on
  every activation blur (a context bounce through a text-rich node); it is no
  longer focusable.
- **The formatting readout & AT-tap routing (round 10):** the "18 pixels color
  black…" recital tracked DOM focus RESIDING in the prose (post-play) — text
  runs near the focus get their attributes exposed and TalkBack recites them
  per swipe. Round 11 nailed the asymmetry (owner's observation: the
  Continue/Start double-tap focus announcements were ALWAYS clean —
  "Paragraph i of N" only): a FOCUS-event announcement reads the accessible
  NAME (a plain string), while a SWIPE reads the node's TEXT RUNS with their
  formatting attributes. Round-11 attempt: a NAMED, EMPTY `role="text"` leaf
  — both announcement paths read the name, no text runs to recite. (Two dead
  ends before it: bare aria-label on a paragraph is name-prohibited and
  Chromium strips it; announce-then-release blur dropped TalkBack's a11y
  focus to the page root on device — "Brave Atrium Web View", navigation from
  scratch — so focus RESIDES on the shadow again.) DEVICE VERDICT (round 12):
  Blink computes that name (CDP-verified) but the ANDROID projection DROPS it
  — focus announced nothing, and TalkBack's ML content detection narrated the
  pixels underneath ("detected: text, 2 inches"). Round 12 A/Bs the two
  remaining name channels via `?srsh=flat|img|off`: "flat" = role="text" +
  aria-label + TEXT CONTENT (content keeps the speech path alive; flattening
  may strip the recited run attributes), "img" = role="img" + aria-label (the
  alt-text channel; may append "Image"), "off" = the round-11 control.
  ROUND-13 VERDICT: none satisfied — the aria-label/role name channels are a
  dead family on this Android projection. The BARE round-7 text shadow is
  restored (no role, no aria-label; the only variant that provably announced
  clean labels on device) and the ?srsh toggle is deleted. The open cost
  carried forward: text runs + resident focus may re-invite the formatting
  recital — the next iteration target.
  And TalkBack's injected tap lands at the target's
  VIEWPORT-CLIPPED CENTER (probe: within ~1px), so AT clicks are routed by
  visible-center matching: the shadow whose visible-center matches the point
  gets toggled regardless of what the point physically hit; an AT click
  matching NO center (a clamped tap aimed at a hidden paragraph) is SUPPRESSED
  on the reading surface — doing nothing beats toggling the paragraph it
  happened to land in. The follow-scroll also YIELDS to external scrolls
  (TalkBack's show-on-screen fires no touch events; scroll positions we didn't
  write suspend the follow for ~5s) so swiped-to paragraphs stay in view for
  the double-tap.
- The dialog is named "Passage: {title}"; title/meta/masthead chrome are
  aria-hidden (swipe order: back → [restart] → play → refine → download → edit
  → share → archive → delete → paragraphs).
- The docked player is pointer-only (aria-hidden, untabbable). The ONLY spoken
  player states are "rendering"/"fetching" via one live region
  (`PlayerStateAnnouncer`), 2s leading-edge throttle. "paused" is never spoken.
- An inter-paragraph HOLD (~1.5s of encoded silence appended into the gapless
  stream — never a pause, which would kill background audio) gives every
  boundary a beat the cursor-follow tick is spoken into. It is **opt-in**, gated
  behind the Settings → ACCESSIBILITY **"Screen reader gaps"** toggle (on-device
  / localStorage, `src/lib/sr-gaps-flag.ts`, **default OFF**): PlayerProvider
  creates the engine with a `holdUrl` only when the flag is on, and flips it live
  via `engine.setHold()` on the flag-changed/`storage` events (no reload). With
  the flag OFF (the default) no pad is appended and paragraph boundaries have no
  gap. The announcement boundary (TRACK_CHANGED) fires at pad START — keyed on the
  known next-clip boundary minus the pad's fixed length, so it holds even for
  clips that streamed in without X-Audio-Duration (round 8: the header-gated
  version degraded to pad-END for cold misses, putting the tick on top of the
  next paragraph's first words). `holdSeconds` in PlayerProvider MUST match
  the asset. (The `?srrd` A/B toggle is gone — the round-7 device verdict
  rejected both roledescription variants in favor of the shadow elements.)
- A **SR lead-in beat** (`SnippetView.startWithLeadIn`, `leadInMs`) gives the
  SAME breathing room at every USER-TRIGGERED start — Listen, Continue, Restart,
  and double-tapping another paragraph. Each of those moves focus onto a paragraph,
  so a screen reader announces it ("Paragraph 12 of 57"); without a beat the
  narration talks over that announcement (the device demo showed exactly this
  overlap at Continue and paragraph taps). So we hold the narration SILENT for the
  beat: focus the paragraph, position the queue at its start PAUSED, and begin the
  narration only after it. The beat's length **scales to the announcement** (`leadInMs`,
  keyed on the same `announceCount` as the label tier): ~1s while the label is
  still long (full / terse), 0.7s once it's minimal ("14"). Unlike the inter-paragraph hold this is a **pause**,
  not encoded silence — and that's correct here: these are all FOREGROUND actions
  starting from a paused/idle state, so there's no backgrounded gap to drop audio
  focus (the encoded-silence property the hold needs). Owner's call: these all
  resume at the **paragraph start** (Continue drops sentence-level resume), so
  every start lands on a clip boundary. Cancelled by a superseding start, an
  in-place pause/toggle, or leaving the passage. Sighted users pay the ~1s too
  (SR presence isn't detectable) — it's a cheap beat, and unlike the opt-in
  inter-paragraph hold this lead-in is NOT gated behind the "Screen reader gaps"
  toggle (it fires on every user-triggered start regardless).

### The formatting recital — mechanism found, from the TalkBack source (round 14)

Rounds 9–13 could see the recital ("start 18 pixels color black background color
white font source serif 4") but never its *trigger* — only that it fired on "the
first swipe after a play event" and never on the Continue/Start focus itself. The
TalkBack source settles it:

- TalkBack's **Speak text formatting** reads the CSS-derived spans Chromium hangs
  on a text node (font-family/size, fg/bg color) via `TextFormattingInfo`
  (`utils/.../output/TextFormattingInfo.java`), and **suppresses repeats** by
  diffing against a cached `InlineFormattingHistory` on the `SpeechController`.
  Two shadows with identical CSS diff to nothing → silent. That is why *most*
  swipes are clean.
- The cache is wiped by a `RESET_FORMATTING_HISTORY` speech action, emitted from
  **`FocusActor.newItemFocused`**: on every accessibility-focus change whose
  `sourceAction` is **neither `LOGICAL_NAVIGATION` (a swipe) nor
  `TOUCH_EXPLORATION` (explore-by-touch)**. After a reset the next node's
  formatting has no baseline to diff against, so the **full** formatting is read.
- A web `element.focus()` reaches TalkBack as **`FOCUS_SYNCHRONIZATION`** (a11y
  focus synced to input focus) — a reset source. So **every `focusParagraph()`
  that actually MOVES focus arms exactly one formatting recital on the next
  swipe.** This is the whole phenomenon: focus-on-play, re-anchor-on-pause and
  activation-anchor are all programmatic focuses.

Why it fired after *every* play event (not just the first): a tap on the
non-focusable real paragraph **blurs the focused shadow to `<body>`** by browser
default (reproduced in headless Chromium — a real mouse/touch tap on a
non-focusable sibling blurs the focused element; a synthetic `dispatchEvent`
does not, which is why the older specs modelled the blur by hand). Our
activation/pause re-anchor then `focus()`es the shadow back — a genuine
body→shadow *move* → `FOCUS_SYNCHRONIZATION` → reset → recital on the next swipe.

**Fix attempt (round 14a):** `preventDefault()` on the reading paragraph's
`pointerdown` (`ReadingParagraph`, `SnippetView.tsx`). It cancels the browser's
focus default so a *tap* never blurs the shadow to `<body>`; focus stays put, so
the activation/pause re-anchor `focusParagraph()` for the same paragraph is a
browser no-op → no reset for the toggle-in-place case. Verified in Chromium the
tap still delivers its `click`, so sentence-seek and AT-toggle routing are
untouched. **This is correct but did NOT fix the owner's actual complaint** — see
14b.

**Round 14b — the real source (device audio + telemetry, triangulated).** A
device pass WITH TalkBack audio showed the recital still firing ~once per
paragraph the audio advanced through (not once per session), each followed by a
burst of clean `"N of 57"` swipes until the next one. Correlating the recital
times against `sr.probe` `focusin` (playing=true) events nailed it: the reset
source in a *listening* session is **cursor-follow** — every gapless auto-advance
boundary calls `focusParagraph()` onto the now-playing paragraph, a programmatic
`FOCUS_SYNCHRONIZATION` that resets the formatting history, so the reader's next
swipe recites. The same telemetry exposed a sibling problem: cursor-follow also
**yanks a read-ahead reader backward** (`"38 of 57"` → `"36 of 57"`) to wherever
the audio is, every boundary. Owner's call: keep cursor-follow, kill the recital
**at the source** instead.

**Fix (round 14b): `font-size: 0` on `.sr-shadow`.** TalkBack announces a WEB
node's formatting only when the node's accessible text carries an
`AbsoluteSizeSpan` (`supportInlineFormatting` →
`hasTargetSpan(node.getText(), AbsoluteSizeSpan.class)` in
`EventTypeViewAccessibilityFocusedFeedbackRule`). Chromium's Android bridge adds
that span only for a static-text node that `HasFloatAttribute(kFontSize)`
(`browser_accessibility_android.cc`), and Blink serializes `kFontSize` only for a
**non-zero `SpecifiedFontSize()`** (`ax_object.cc` `if (FontSize())`). So a zero
*specified* size on the invisible shadow removes the span and gates the entire
`"start 18 pixels color…"` recital off — no matter how often cursor-follow resets
the history. Verified in Chromium that the label survives: the static text keeps
its accessible name and is `ignored:false` at `font-size:0`. The shadow is
transparent and box-sized by `inset:0`, so zeroing the font changes nothing
visual or geometric (focus rect + double-tap fall-through unaffected). CI pins the
CSS lever + proves the label isn't pruned; the Android span removal itself is
device-verified. Cursor-follow (and its backward-yank) is left as-is per the
owner — a separate future call.

Verified via ariaSnapshot in `tests/integration/ui/passage-sr.spec.ts`.

Device rounds 3-4 (TalkBack, Brave/Android) refined the model with MEASURED
facts (sr.probe telemetry + gemini-2.5-pro diarization): TalkBack double-tap on
a CLICKABLE node = mouse-typed pointer events with a 0-1ms press at the node
center (round 8 measured the role-less-node counterpart: an INJECTED touch tap
— hence the duration+up-proximity discriminator above, which supersedes the
round-4 type-based one); DOM focus never fires on swipe-explore there, so
announcements ride over DUCKED (not paused) TTS — the platform's own
mitigation; the loading word is held ≥3s so polite live regions actually get
voiced. (Rounds 4-6 also carried a focus-pause + consumed-pause dance for the
double-tap's focusin half; the round-7 shadow rework made both unreachable and
they were removed.)
