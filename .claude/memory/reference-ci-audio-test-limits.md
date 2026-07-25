---
name: ci-audio-test-limits
description: "What Playwright CI can and cannot test for the audio player — bundled Chromium DOES decode AAC/fMP4; CDP page-freeze is a no-op so the background-drop bug can't be reproduced in CI."
metadata:
  node_type: memory
  type: reference
---

Two empirically-validated facts (Playwright 1.60, June 2026) that shape how the
[[audio-player]] background-audio work can be tested. Both contradict common
assumptions — verified by standalone Playwright scripts against the real
`silence.m4a` fixture (`audio/mp4; codecs="mp4a.40.2"`).

**1. Bundled Chromium DOES decode + play our AAC/fMP4.** Headless Shell 148 (the
default `chromium` Playwright project) returns `MediaSource.isTypeSupported` =
true, `canPlayType` = "probably", and **`currentTime` actually advances** on both
the plain `<audio>` and the MSE-append path. The widespread "Playwright Chromium
strips proprietary codecs" claim is about **H.264 video** — **AAC-LC audio decode
works**. So real-playback assertions (currentTime monotonic, `playing`/`ended`
events, MSE append) run on the default project — **no `channel: "chrome"` needed.**

**2. CDP `Page.setWebLifecycleState('frozen')` is a NO-OP in headless Chromium.**
The command is accepted (no error) but **nothing freezes**: the `freeze` event
never fires, pending `setTimeout`/`fetch` both complete "while frozen," and active
audio keeps advancing. `Emulation.setVisibilityState` no longer exists in this CDP
(`'... wasn't found'`), so you can't even set the page hidden as a precondition.
**Conclusion: the real background/lock-screen condition (OS page-freeze + audio-
focus loss) CANNOT be reproduced in CI.** Don't build a "freeze reproduces the
drop" test — it would pass vacuously.

**Therefore CI tests assert INVARIANTS/proxies, not the bug:**
- mediaSession metadata set/updated per track (Playwright; already done).
- mediaSession action handlers registered + each captured handler dispatches the
  right reducer action — **unit-testable in vitest/jsdom** by spying on a mock
  `navigator.mediaSession.setActionHandler` (you can't invoke a real handler from
  page JS, so spy on registration + test the callback directly).
- Audio element persists across clip transitions (same node identity, no remount).
- `visibilitychange`→hidden does NOT pause playback.
- **Continuity invariant (the gapless-fix signature):** across a clip boundary the
  element never goes `paused`/`emptied` and `currentTime` is monotonic. This is the
  strongest CI proxy for the bug and only holds if the fix is truly gapless — which
  is why the gapless approach is far more automatable than a per-clip-rebuild
  mitigation. Matches Chrome's rule that "a page playing audio is opted out of
  freezing": no gap → never freeze-eligible.

Irreducible manual residue: true on-device background/locked playback (Android
audio-focus, iOS ManagedMediaSource) — no CDP trick closes it. Relates to
[[audio-player]].
