---
name: project-haptics
description: "Haptic feedback seam — soft/medium/hard intensity vocab + the global \"hard on every state-changing tap\" listener"
metadata: 
  node_type: memory
  type: project
  originSessionId: 59534d4b-98a7-43a9-a772-92bb88d54890
---

PR #160 (`feat/haptics-everywhere`): app-wide haptics.

**The seam is `haptic(level)` in `src/lib/haptics.ts`** (NOT `vibrate()`; there is no
literal `vibrate_ms` — the "value" is the `PATTERN` ms map inside the seam). Wraps
`navigator.vibrate` → Android-only, a clean no-op on iOS/desktop and in headless
Chromium (and in the test build, like trackEvent).

**Vocabulary is INTENSITY, not semantics:** `soft` (4ms) < `medium` (6ms) < `hard`
(8ms). Replaced the old semantic kinds (these are the only 4 explicit call sites):
scrubber detent bump `snap`→**soft**; sentence auto-advance `sentence`→**medium**
(`requireActive`); scrubber grab + tap-to-seek `tap`→**hard**. Values kept subtle
(owner ruled "keep current values"), so existing sites buzz identically.

**The general rule "every pointer-down that changes UI/system state buzzes `hard`"
is implemented as ONE global capture-phase `pointerdown` listener** —
`installGlobalTapHaptics()` in haptics.ts, mounted via `HapticsProvider` (returns
null) in the root layout. There is NO shared Button component, so this is the
central seam instead of ~30 per-site edits. New buttons get haptics for free.
The interactive selector set is the authoritative list: `button:not([disabled])`,
`[role=button|menuitem|switch|link]`, `a[href]`, and `[data-haptic="hard"]`
(opt-in — applied to the 3 dialog scrims that dismiss on tap: ConfirmDialog /
NotificationExplainer / ShareSheet). `isInteractiveTarget()` is the pure decision
fn (skips `[disabled]`, `aria-disabled=true`, and a `data-haptic="off"` ancestor).

**Deliberately excluded** (don't "fix" these): text inputs/textareas (focusing a
field isn't an action); the reading-view sentence tap (a plain div that self-fires
`hard` ONLY when a tap resolves a seek — kept out of the selector so no double-buzz);
the scrubber `<input type=range>` (keeps its own hard-grab + soft-detents).

Tests: `tests/unit/haptics.test.ts` (jsdom — vocab/ordering, `isInteractiveTarget`,
`installGlobalTapHaptics`); `tests/integration/ui/haptics.spec.ts` stubs
`navigator.vibrate` into sessionStorage and asserts card/button/menuitem/nav-tab all
buzz hard, inert DOM doesn't. **e2e MUST run on a PROD build** (`PROD=1`, build
first) — `next dev` 500s `/api/items` with `base(...).toISOString is not a function`
(the known pg.ts dev-mode re-entrancy bug, see [[project-direct-pg]] /
[[project-reading-ui-settle]]). Related autonomous haptic context in
[[project-sentence-highlight]].
