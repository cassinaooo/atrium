# The screen-reader experience: ideal vs. current

The owner's question after the Orca demo rounds: *what would the ideal
experience for these customers be, and how far are we from it?* Both
transcripts below are real artifacts — "current" is Orca's own dispatch log
from the final validated session (2026-07-07, prod build with the four a11y
fixes); "ideal" is the design target.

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

```
SR:  Google Chrome for Testing frame.
SR:  Address and search bar autocomplete localhost:3210/app.
SR:  Atrium document web.
SR:  Finished loading Atrium.
SR:  Page has 3 landmarks, 1 heading, 8 unvisited links.
SR:  Loading.  Please wait.
SR:  Open passage: Moby-Dick link.
     [Enter]
SR:  Reading: Moby-DickPassageMoby-Dick 1 min listen◦     ← run-on, duplicated
SR:  Reading: Moby-Dick
SR:  Play snippet audio push button.
     [Enter]
SR:  rendering
App: "Call me Ishmael. Some years ago …"        ← clean through the fade-out
```

External rating of the recorded end-to-end session: **9/10** ("excellent and
very clear … seamless transition"), docked only for the (deliberate,
experienced-user) speech rate.

## How far are we?

**Working, validated end-to-end:** the journey is fully navigable by ear —
labelled cards, the "Reading: {title}" announcement, a named Play control,
and (after the four fixes in this PR series) **zero app-initiated speech over
the narration**: no "reading aloud" announcement, no karaoke-highlight echo,
no ticking label churn. State still announces in silence ("paused", errors).

**Gaps to ideal (ranked):**

1. **Announcement redundancy at the handoff.** Opening a passage yields a
   run-on ("Reading: Moby-DickPassageMoby-Dick 1 min listen◦") plus a repeat —
   the live region, the dialog name and the heading all carry the title.
   Fix direction: make the overlay's accessible name/live-region text a
   single concise utterance ("Reading Moby-Dick"), keep the metadata for
   on-demand reading. Small, app-side, high value.
2. **The speech queue vs. the Play press.** If the user activates Play before
   the screen reader finishes its queue, the queue tail plays over the
   narration. Real SR users handle this reflexively (Ctrl = shush — our demo
   does the same), and the web platform offers no reliable "SR is speaking"
   signal. Mitigation = shorter announcements (gap 1); a bigger idea (auto-
   duck narration onset for its first ~2s) is possible but speculative.
3. **First-launch prompts don't trap keyboard focus.** The notification
   explainer's scrim blocks pointers only — focus/Enter reaches controls
   underneath (found live in session 1). Needs `useFocusTrap`, like the
   reader overlay. Real bug, queued follow-up.
4. **Beyond screen readers:** contrast (audit finding 6) still sub-AA — the
   marketing claim stays scoped to VoiceOver/TalkBack semantics; and a true
   on-device TalkBack pass remains the last confirmatory step (operator:
   nested virtualization → Android emulator).

**Net:** the core promise — bring text in, press Listen, control it entirely
by ear — is real today and demonstrably clean. What separates us from ideal
is announcement *brevity*, not capability.
