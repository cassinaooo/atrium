---
name: project-sentence-refine-breathe
description: PR
metadata: 
  node_type: memory
  type: project
  originSessionId: 2b1084ce-926a-4403-b3f2-8f39e7ea4ca5
---

Branch `feature/sentence-refine-breathe`, PR #122. Three changes to the reading view, ALL
gated on `isAlignmentEnabled()` — estimate-only mode is byte-for-byte unchanged. Builds on
[[project-forced-alignment]] / [[project-forced-alignment-streaming]] / [[project-sentence-highlight]].

**1. Breathing "refining" state.** A sentence the client is actively refining BREATHES: opacity
`0.2 ↔ 0.5, 1.8s ease-in-out` (`@keyframes ssh-breathe`; on-device tuned: 0.3↔0.5/2s → 0.2↔0.6/1.4s
too strong → settled 0.2↔0.5/1.8s, where the 0.5 bright end matches the stable dim so it settles
seamlessly; was strengthened per
on-device feedback PR #126), settling on the existing subtle dim (0.50) once rendered AND its
start is certain. Pure derivation `refiningSentenceKeys` (src/lib/refining.ts) =
`requested ∧ ¬(rendered ∧ startCertain)`. Applied as a `data-refining` attribute in
`useSpokenScroll`'s self-heal rAF pass (`applyRefining`, alongside `applyHighlight`) so it
survives the ~4Hz re-render wipe. The ACTIVE spoken sentence overrides breathing
(CSS `[data-active-sentence] { animation:none }`) — sequential playback can reach an uncertain
sentence; it's committed/playing so it shows the lamp, not breathing. `prefers-reduced-motion`
holds the static dim.

**SCOPE — breathing ≠ fetch scope (PR #126, on-device fix).** Breathing's `requested` set is
NOT `alignWarm` (which includes the warm-ahead PREFETCH window active+1..+2). Painting the
prefetch as refining lit up far/unrelated paragraphs the reader wasn't looking at (reported:
"On the morning…"/"Terror…" two paragraphs ahead breathing). So breathing is scoped to
`refiningSegments` = **active segment + pending-seek target ONLY**; alignment is still
warm-ahead FETCHED via `alignWarm` (for the audio gate / fast landing) — the two sets are
deliberately different (fetch wide, paint narrow). RULE: don't visually mark background
prefetch; only show "refining" for what the reader is engaged with (reading or tapped-to-jump).
NOTE: the separate "entire section above/below subtle" around the active paragraph is the
PRE-EXISTING spoken-sentence dim on a long multi-sentence paragraph (one audio segment, its
non-spoken sentences dimmed) — NOT breathing, not changed. GOTCHA reproducing locally: the
~0.5s `silence.m4a` fixture ADVANCES the playhead into the next segment (making it active →
legitimately refining), so freeze the clip (`pause()` + `currentTime=0`) before asserting a
warm-ahead segment is calm.

**2. Audio-certainty gate.** Audio only begins AT a sentence once its start is known with
certainty: `sentenceStartCertain(alignment, i)` (alignment-weights.ts) = present + inside the
trust boundary `K` + non-null start; shares `trustBoundary()` with `alignedWeights` so the gate
and weights never disagree. `seekToSentence` (immediate path) + the deferred resolver require
it for a NON-zero sentence before seeking/playing; else the jump stays pending (pinned +
breathing). Sentence 0 (clip start = 0) and continuous sequential playback are EXEMPT — Play
never blocks. SAFETY VALVE (user-chosen): if alignment never arrives, the resolver `CEILING_MS`
(65s, sized to outlast the ~60s align poll ladder) falls back to the estimate so the UI never
hangs. Resolver reads weights/alignment via LIVE refs (`weightsRef`/`alignmentsRef`) so a
deferred jump lands on the REAL aligned target the moment alignment arrives mid-wait. The
wedge timeout now only fires while still BUFFERING the target (`!buffered`), not while waiting
on certainty (a cache hit buffers instantly).

**3. Revived Realtime streaming delivery.** The streaming aligner already pushes incremental
`alignment_ready` `done=false` rows, but the BROWSER never got them: the owner-select RLS keyed
on the `app.google_id` GUC (only the SERVICE client sets it) → client fell back to the poll
(`align.stream_partial` = 0 in prod). Fix: `GET /api/realtime/token` mints a short-lived
Supabase JWT (`mintRealtimeToken`, HS256, carries `google_id` + `authenticated` role; 204 when
no secret), `useAlignment` calls `supabase.realtime.setAuth(token)` before subscribing →
`partialAlignment` deltas now arrive. **RLS GOTCHA:** a plain subquery into snippets/users from
the new JWT policy is itself blocked by THEIR RLS under the `authenticated` role — must use a
`SECURITY DEFINER` ownership fn (`alignment_ready_is_owner`, migration
20260620120000) that bypasses it. The original GUC policy stays (additive/expand-contract);
service_role bypasses. terraform: `SUPABASE_JWT_SECRET` from Secret Manager gated on a new
`enable_realtime_alignment` flag (default off), mirroring `enable_push`/`enable_aligner`.
**OPERATOR STEP:** create SM secret `SUPABASE_JWT_SECRET` (Supabase → Project Settings → API →
JWT Secret) + `TF_VAR_enable_realtime_alignment=true`; until then realtime stays poll-only.
Realtime delivery is DEVICE-ONLY testable (NextAuth, per [[project-forced-alignment]]); RLS +
token mint + route are unit/SQL-verified.

**REALTIME STILL NOT DELIVERING AFTER ENABLING THE FLAG (2026-06-21, debugging in progress).**
After the operator set `SUPABASE_JWT_SECRET` + flag, realtime STILL delivered 0 rows
(`align.realtime`/`stream_partial` = 0; clients climbing the poll ladder to attempt 5-7) despite
**68 `alignment_ready` rows inserted in 30 min**. Verified everything in OUR control is correct
(via Supabase MCP on prod project `<supabase-project-ref>`): the JWT policy + `alignment_ready_is_owner`
fn + the `supabase_realtime` publication all present, the fn resolves owner→true/other→false, the
Vercel env var is set + the deploy postdates it, and `release.yml` runs `supabase db push` so
migrations reach prod. So the Realtime SOCKET is rejecting our minted token, silently.
KEY FINDING: the prod project is on the **new Supabase key system** (`sb_publishable_`/`sb_secret_`
keys; JWKS publishes an **ES256** asymmetric key). BUT the dashboard (Project Settings → API → JWT
Keys → "Legacy JWT Secret") shows the legacy HS256 secret is **"still used — used only to verify
JWTs"** (NOT revoked), and the operator confirmed `SUPABASE_JWT_SECRET` matches it. So legacy
HS256 self-signed tokens SHOULD be accepted → **no need to switch token types / third-party auth**
(yet). Likely culprit being tested: the token was missing **`aud:"authenticated"`** (Supabase
verification commonly requires it) — added to `mintRealtimeToken`. ADDED INSTRUMENTATION (the
realtime path swallowed its result → silent): `align.realtime_token` (browser got a token? ok/reason)
+ `align.realtime_status` (SUBSCRIBED vs CHANNEL_ERROR/TIMED_OUT + error msg) in `useAlignment`.
Next: deploy, read those in prod Sentry — SUBSCRIBED+`align.realtime` appearing = fixed; persistent
CHANNEL_ERROR with correct secret+claims ⇒ the new Realtime won't honor legacy-HS256 USER tokens ⇒
THEN switch to third-party auth (register a NextAuth-issued JWKS with Supabase). GOTCHA: can't
self-sign with the project's ES256 key (Supabase holds the private half — JWKS is verify-only).
LOCAL realtime e2e is IMPOSSIBLE on this VM: the lean `supabase start` (`-x storage-api -x imgproxy`,
analytics off) brings up NO realtime container (`/realtime/v1` = 503); also note TWO local stacks
can coexist (`*_reader-app` on :54322 vs a stray `*_reader-8b381c7e`) — seed/migrate the one the app
actually uses (DATABASE_URL → :54322), they drift. Node realtime client needs `ws` (`npm i ws
--no-save`) + `createClient(url, key, { realtime: { transport: ws } })` on Node 20.

**ROOT CAUSE FOUND — CSP blocked the Realtime WebSocket (PR #126, eecc0b0).** With the
instrumentation deployed to preview, the verdict was unambiguous: `align.realtime_token` = 200
(token minted fine) but `align.realtime_status` = **CHANNEL_ERROR "channel error: transport
failure"** — the WebSocket never opened. NOT auth. `next.config.ts` CSP `connect-src` had
`https://*.supabase.co` but NOT `wss://*.supabase.co`, and Realtime connects via
`wss://<ref>.supabase.co/realtime/v1/websocket`. **CSP treats `https:` and `wss:` as DISTINCT
schemes — the https grant does NOT cover the socket.** The app had never opened a browser→Supabase
socket before (data path is browser→Next API routes→pg), so the gap was latent. Fix: add
`wss://*.supabase.co` to connect-src (guarded by tests/unit/csp-telemetry.test.ts). So the `aud`
claim / legacy-HS256-vs-ES256 / third-party-auth were ALL RED HERRINGS — token was always fine.
RULE: any new browser→3rd-party WebSocket needs an explicit `wss://` connect-src grant (same
silent-block class as media-src blob: / *.sentry.io).

**STREAMING-PARTIAL audio_sec ≠ clip total → last-sentence FLASH (seg-82, PR #126).** Once
Realtime actually delivered partials, a new highlight bug surfaced: a streaming `alignment_ready`
partial carries `audio_sec` = synthesized-SO-FAR (e.g. 10.5s) NOT the clip total (~135s), but
`alignedWeights` treated it as the total → the not-yet-finalized TAIL collapsed to ~0 width AND
the highlight's duration denominator (sum of weights) shrank to ~audio_sec. With the playhead past
audio_sec (e.g. you'd seeked mid-paragraph), `progress = currentTime/audio_sec >> 1` → clamps to 1
→ the LAST sentence flashes for a few seconds until the canonical object (real audio_sec) lands.
Diagnosed from `align.applied audio_sec=10.5` + `seek.highlight sentence 13` (n=14) in preview.
Fix: in `alignedWeights`, when `tailSec <= EPS` (no real audio budget for the tail = the partial
case), keep the tail on its FULL char estimate (base weights are already char-units) instead of
collapsing → paragraph spans ~true length, denominator stays ~clip duration, mid-progress lands
mid-paragraph. RULE: a partial alignment's audio_sec is synth-so-far, never the clip total — don't
let it scale the whole paragraph's weights/denominator. DEBUG GOTCHA: **Brave Shields blocks
`*.sentry.io`**, so ALL client telemetry (web_vital, align.*) silently vanishes while SERVER
(Vercel) logs still flow — if client Sentry events are 0 but the page is clearly live, suspect an
ad/tracker blocker before assuming the code is wrong; verify with Shields down / plain Chrome.
CSP is a build-time response header → needs a redeploy to take effect.

**Batch fallback — KEPT (do NOT drop), grounded in prod logs** (since streaming revision
`aligner-00024-5jt` hit 100% ~2026-06-20 15:33 UTC). Streaming is reliable+fast for COLD
first-plays (`align.stream_done` 16/16, `wall_sec` ~11s median, immune to the moov-poison + cold-poll-400
failures that only hit the batch DOWNLOAD path). BUT batch is the SOLE alignment path for
cache-hit replays / iOS-native buffered synth / legacy audio / re-chunks (no live PCM to tee) —
14 of 30 in-window alignments. Dropping it strands that content on the estimate AND breaks the
audio gate for those paragraphs. Client-POV latency: warm hit ~1.1s (`align.hit` attempt 0),
cold streaming ~synth+11s, cache-miss batch ~18s (`ms_total`; download m4a + ffmpeg decode +
align). `align.applied` ~95% real (11 aligned + 8 partial + 1 estimate).

**B→C follow-up (deferred, decided):** the client read is ALREADY "streaming, instant on a hit"
(the poll); the server duality is irreducible INPUT (live PCM vs stored m4a — can't tee
non-existent PCM). This PR = C's highest-value piece (revived Realtime → cold-tee deltas reach
the client). NEXT = B: unify `/align` + `/align/stream` into one always-incremental aligner
endpoint so the BATCH path also emits per-sentence rows (today only `/align/stream` does:
service.py incremental `done=false`; `/align` one final nudge). Deferred because it touches the
Python aligner + an operator-gated Cloud Run traffic-pin deploy (the #120 footgun) — don't
couple to a Vercel-app PR. C's client-ladder-demotion is lowest value (poll must stay as the
Realtime safety net). **SHIPPED in PR #127 — see [[project-streaming-align-unify]].**

**TEST GOTCHA — alignment-on e2e in a single build.** `NEXT_PUBLIC_ALIGNMENT_ENABLED` is a
build-time NEXT_PUBLIC constant; CI ui builds it OFF (estimate mode → existing seek/highlight
specs assume it). Enabling it globally BREAKS those specs (the gate defers their non-zero
immediate seeks). So `isAlignmentEnabled()` honors a `test-alignment=1` CLIENT cookie (mirrors
the DISABLE_AUTH/`test-worker` cookie pattern in src/auth.ts): the breathe spec
(`sentence-refine-breathe.spec.ts`) sets it to opt into alignment-on; CI's estimate specs don't,
so they're untouched. Keep `NEXT_PUBLIC_ALIGNMENT_ENABLED` OFF in `.env.local`/`.env.test` for
local parity with CI. Verify breathing via the DOM (`data-refining` + computed
`animationName==ssh-breathe` + opacity), NOT Gemini — at a breathe frame opacity ~0.4–0.5 reads
as "black" to Gemini (false alarm).
