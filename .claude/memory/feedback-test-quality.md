---
name: feedback-test-quality
description: "Test-quality conventions surfaced by the parallel test-suite audit — avoid can't-fail assertions and fixed-wait flakiness"
metadata: 
  node_type: memory
  type: feedback
  originSessionId: c2934242-b014-4226-a7ae-8eca750bc8e2
---

A full parallel audit of the test suite (59 files) surfaced recurring anti-patterns. Avoid
these when writing/reviewing tests here.

**Why:** several tests passed green while asserting nothing falsifiable (false confidence),
and Playwright flakiness traced to fixed waits + shared-DB state.

**How to apply:**
- **Don't assert a value against itself.** `expect(CONST).toBe("x")` where `CONST` is the
  imported constant is a tautology — delete it.
- **Assert on what the code BUILT, not the mock echo.** For a route, assert
  `vi.mocked(fn).mock.calls[0][...]` (the args the route passed), not the response body that
  just echoes the mock's return value.
- **Guard regex/scan guards with a positive control** (e.g. `no-jsdom-in-src`): assert the
  regex matches a known-bad string, else a broken regex makes the whole guard pass silently.
- **UI removal/absence checks must first prove the page rendered** (e.g. `tab-active`
  visible) — otherwise a blank/errored page also has "0 matches" and the test can't fail.
- **Distinguish actions at the DB level.** Swipe-left (delete) vs swipe-right (archive) both
  just remove the card; assert `archival_status` (`deleted` vs `archived` — both are
  SOFT-deletes via `deleteItem`/`updateItem`) to prove which happened.
- **Poll, don't fixed-wait.** Replace `waitForTimeout(N)` with `expect.poll`/web-first
  assertions. A synchronous handler (e.g. `visibilitychange`) needs no wait at all.
- **Don't open a timing WINDOW with a fixed-delay route mock — GATE it.** A test that
  needs to observe a transient "loading/rendering" state used `page.route` with
  `setTimeout(1200)` to delay a clip. Green on dev, RED on CI: under the 4-worker prod
  build, pre-tap setup (longer fixtures, contention) outran the timer, so the clip was
  already ready and the transient state never appeared. Fix: gate the route on a promise
  the test RELEASES after asserting the state (`const g = new Promise(r => release = r);
  route: if (match) await g; … assert … release();`) — deterministic regardless of runner
  speed. Same root class as fixed-wait: never race the test against a wall-clock timer.
  (sentence-seek.spec not-ready/loading specs, PR #109.)
- **Reseed in `beforeEach`, not `beforeAll`,** for mutating Playwright specs — otherwise a
  CI retry of one test runs on the previous run's mutated leftovers.
- **PostGREST gotcha:** a PATCH with a wrong key / missing row returns **2xx with 0 rows
  affected**, so fire-and-forget test setup silently no-ops. Use `Prefer: return=representation`
  and assert `rows.length > 0`. (Same class as the dummy-`.env` keys that bit the UI suite.)
- **Tests asserting EMPTY state must request the `uid` fixture.** The per-test DB wipe
  runs ONLY when a test destructures `uid` (`_fixtures.ts`); a `({ page, context })` test
  asserting shared-empty / list-is-empty silently depends on worker-scheduling luck — a
  sibling test's inserted rows leak in when both land on the same worker, and merely ADDING
  an unrelated spec file reshuffles the fullyParallel distribution and detonates it (PR #221
  notification-prompt flake). Reference it as `uid` + `void uid;` (lint-clean).

Landed in PRs `test/audit-p0-p1-fixes` (P0/P1) and `fix/snippet-regenerate-speech` (a real
bug the audit's coverage-gap finding caught). Relates to [[feedback-shared-supabase]].
