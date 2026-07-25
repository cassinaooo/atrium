---
name: project-landing-demos-handoff
description: PR #188 landing-demos state (round 5), pipeline map, SR-recording gotchas
metadata: 
  node_type: memory
  type: project
  originSessionId: 55b60dcb-5d5b-40b1-9c7a-c2fac1e24e6a
---

**PR #188 (`feat/landing-demos`) state after round 6 (2026-07-08, `a592327`):**
all owner feedback closed; screen-reader gaps 1–3 fixed IN THE APP. Read the PR
thread top-to-bottom first (round-4 comment posted; owner authorized comment posting).

- **Demos in `landing/media/`:** patio11 (hero) · focus (Princess Bride ×5 ¶s,
  per-segment word captions, sync 10/10, music only at title card) · offline
  (~5s moving download beat, 26.6s cut) · imagine (Orca session, ideal
  transcript, 10/10 zero overlap). Review copies:
  `gs://reader-app-496702-ui-previews/landing-demo/` (focus-demo-v7,
  offline-demo-v5, imagine-demo-v5 current). Round 5: captions stop AT the
  punchline (not the card), no ASS comma-escaping (Text is the last Dialogue
  field — escaping burned a literal 'word\,'), TTS out 1.1s / music ramp 3s,
  imagine opens on "Atrium document web" (browser-chrome announcements trimmed).
- **Caption alignment (align-captions.mjs):** DO NOT use Gemini for word TIMES
  at all — whole-wav OR per-segment, it compresses around performed
  [sigh]/[gasp] pauses (v7 captions ran ~2s AHEAD by mid-video), and m4a
  container durations under-report decoded concat positions (manifest anchors
  drift). Times now come from **faster-whisper** (`whisper-align.py`, base.en
  int8 CPU, word_timestamps) on the clean TTS wav, Needleman-Wunsch-mapped
  onto OUR verbatim transcript (whisper text never trusted). Chunk display is
  capped 1.6s past its last word so captions CLEAR during pauses (a lingering
  chunk reads as desync). Cutoff in WORDS (`w45` = through the punchline).
  Verify sync with frame-vs-audio PROBES (extract frame + 2s audio at N
  timestamps, compare caption text vs transcription) — Gemini watch+listen
  video review is 1fps and rated a 2s-drifting cut 10/10. pip was bootstrapped
  via get-pip.py --user (no system pip on this VM).
- **SR-session recording gotchas (the round-4 ghost hunt):**
  - **Orca SayAll-on-load** (default pref) reads the whole page in the
    background OVER the narration and never appears as `SPEECH OUTPUT` — that
    was the "still overlapping" voice in every earlier take. orca-retake.sh now
    writes `general.sayAllOnLoad=false` into `~/.local/share/orca/user-settings.conf`.
  - Gate on `SPEECH DISPATCHER: Speaking` lines (actual espeak traffic), not
    `SPEECH OUTPUT`; espeak drains its queue up to ~12s after dispatch and
    'Got mark' progress lines don't reliably log. The only true "queue done"
    signal is AUDIO SILENCE on the pulse null-sink monitor (exact zeros) —
    `monitorSilence()` in record-orca-session.mjs.
  - Assert narration actually PLAYS (a take once went rendering→paused and
    passed all speech gates). The app announces "rendering" late in the load
    silence — trim it out of the demo cut (it's correct app behavior).
  - orca-debug.log ACCUMULATES sessions — always slice from the last
    "Screen reader on." before reading a transcript.
- **App a11y round-4 fixes (committed `cfda7df`):** ReaderOverlay lands focus on
  the Listen button (visible-text name, no aria-label) in a dialog named
  "Reading {title}" + one concise live region; `ParagraphBody` isolates the
  passage `dangerouslySetInnerHTML` — React RE-COMMITS innerHTML (byte-identical!)
  when another prop on the same element changes, and the children-changed churn
  made Orca drop locus-of-focus and narrate structure over narration;
  `useFocusTrap` strict mode (focusin guard + trap stack) on
  NotificationExplainer/InstallPrompt.
- **Offline demo:** CDP `downloadThroughput` is BYTES/s (1e6 = 8Mbps). The 56%
  freeze was cold TTS synthesis (~1× realtime), NOT bandwidth — pre-warm the
  server cache (fetch every ?seg=N once) before takes; 600000 B/s ≈ 5s beat.
  SW install+reload runs off camera via lib.mjs `startCapture(name, {prepare})`.
- **Ephemeral on this VM (gone after reboot):** `/tmp/landing-demo/music.mp3`
  (owner's Drive ambience, MUSIC_FROM=120), Xvfb :95, dbus env at
  `/tmp/landing-demo/orca-env.txt`, pulse null-sink `capture`, prod servers:
  :3210 = STALE pre-round-4 build (couldn't kill — not this session's), use
  **:3211** (current build, DISABLE_AUTH=true); orca-retake.sh takes BASE_URL.
- **Open follow-ups:** transient "paused" live-region blip during track load
  (worth a debounce); on-device TalkBack (operator: nested virt); contrast/AA.
- **Key docs:** `docs/screen-reader-experience.md` (ideal vs current transcript —
  now matching, gaps 1–3 marked fixed) · `docs/screen-reader-validation.md`
  (findings ledger, rounds 1–3).
