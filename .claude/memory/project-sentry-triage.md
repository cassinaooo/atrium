---
name: sentry-triage
description: "How to access Sentry for triage (now: /sentry-logs skill via direct API — MCP dropped) + the error category currently worth watching (gapless audio path)"
metadata: 
  node_type: memory
  type: project
  originSessionId: 2bfc5a54-b12a-46c2-a668-d52b953804e9
---

First unresolved-issue triage run: **2026-06-08**, branch `chore/sentry-triage`,
PR #85 (report-only; report lives in the PR body, branch is one empty commit —
fixes land in separate PRs). Org/project: **`<sentry-org>` / `reader-app`**.

**ACCESS (updated 2026-06-19 — supersedes the old MCP-only note).** `claude-vps`
**was granted** `secretmanager.versions.access` on `SENTRY_CI_AUTH_TOKEN`, so the
direct REST path now works — and the **Sentry MCP was dropped** (it can't render or
filter custom log attributes; see below). For **structured LOGS** use the
**`/sentry-logs` skill** (`.claude/skills/sentry-logs/`, `gcloud secrets … →` Events
API `ourlogs` dataset). See [[reference-sentry-logs]]. For ISSUES/errors, the same
token hits `…/organizations/<sentry-org>/issues/` (or use the skill pattern). Org/
project `<sentry-org>` / `reader-app`, region `https://us.sentry.io`. See
[[client-instrumentation]] for how the telemetry is wired.

**Working from a SHORT ID (`READER-APP-18`), the 3 endpoints that matter**
(2026-08-01 — `SENTRY_DEBUG_TOKEN` is enough, it's the same read scope; the Sentry
**MCP needs interactive OAuth and is unavailable in a headless run**, so don't plan
around it):
1. `…/organizations/{org}/shortids/{SHORT_ID}/` → the numeric `groupId` plus title,
   `culprit`, `count`, `firstSeen`/`lastSeen`, and the `metadata.filename` +
   `metadata.function` that name the throwing module. Usually enough to diagnose.
2. `…/organizations/{org}/issues/{groupId}/tags/{tag}/` → **the value distribution
   for one tag.** This is the decisive move and has no MCP equivalent:
   `tags/transaction/` answers "is this ONE broken screen or spread across the app?"
   For #289 it proved all 98 events across three issues were on the login page (and
   its legacy `/login` 308 alias) — turning three vague 401 issues into one cause.
   Also useful: `tags/release/`, `tags/os/`, `tags/browser/`.
3. `…/organizations/{org}/issues/{groupId}/events/latest/` → one full event: `tags`
   (incl. the real `url`), `contexts`, breadcrumbs.

`culprit` is fixed per group, so it hints at the screen but does NOT prove the
distribution — always check `tags/transaction/` before concluding "it's only on X".

**Resolve AFTER the fix deploys, not when the PR opens** — Sentry reopens an issue
on the next matching event, so resolving pre-deploy just regresses it. Mark
"Resolved in next release" once merged. Note the read token can't write.

**Error category to watch — the gapless audio path.** At first triage the ENTIRE
unresolved surface was `src/lib/audio-engine.ts` (gapless strategy) on the
`/snippets/:id` route — no auth/share/RLS/SSR issues at all:
- `QuotaExceededError` on `SourceBuffer.appendBuffer` (`pump()`, ~228 events,
  *regressed*) — the single gapless SourceBuffer fills with **unplayed** audio on
  low-memory devices and stalls when `evictBehindPlayhead()` finds nothing behind
  the playhead. Real playback stall → **FIXED in the same PR #85** (forward-buffer
  back-pressure `MAX_BUFFER_AHEAD`=90s in `pump()`). See [[audio-player]].
- `TypeError: network error` (`streamClip()` fetch, 1 event) — transient mobile
  TTS-stream failure reported via the `PlayerProvider.onError` seam; noise.
  **FIXED in PR #85** by routing transient clip-fetch `TypeError`s to an
  `onNetworkError` breadcrumb instead of `captureError`.

**SCOPE NOTE:** this run started report-only ("REPORTS and PROPOSES, does NOT
fix") but the user then asked to fold the fixes into the same PR — so #85 carries
both the triage report (PR body) AND the two audio fixes + tests. If a future
triage is meant to stay report-only, confirm before writing code.

So: audio errors are **handled** (`handled=yes`, captured via `onError`→
`captureError`), and the `onError` seam is currently the main noise source. If
audio-fetch network errors accumulate, downgrade transient ones to breadcrumbs.
`Users: 0` on issues reflects the anonymous/consent-gated PII posture (no user
context attached), NOT low impact — judge by event count + device spread instead.

**Breadcrumbs are NOT queryable; structured logs are (2026-06-16).** A user asked
to replay their seek session via the `sentence_seek.*` breadcrumbs and asked "why
is Sentry disabled on preview." Findings:
- **Sentry is ON for preview** (NOT disabled): gated on DSN-presence (not narrowed
  to prod), `NEXT_PUBLIC_SENTRY_DSN` wired via terraform `local.prod_preview =
  ["production","preview"]`. VERIFIED live: preview **logs** (Jun 8/10) and
  preview **errors** (server-side schema-cache PATCH errors up to Jun 16) exist in
  Sentry. Don't claim preview Sentry is off.
- **The real reason breadcrumbs aren't retrievable:** Sentry breadcrumbs only
  surface ATTACHED TO A CAPTURED EVENT (error/message) — they are not an
  independently queryable stream, and there's **no Session Replay** configured. A
  silent UI bug captures no event → the breadcrumb trail is never transmitted.
- **Sentry is also a no-op locally** (no `NEXT_PUBLIC_SENTRY_DSN` in `.env.local`
  → SDK tree-shaken out on `next dev`). The user's seek session produced 0 Sentry
  data, and the last preview **log** was Jun 10 → they were almost certainly
  testing LOCALLY, not on preview.
- **FIX shipped:** promote the seek lifecycle from `breadcrumb()` to
  `trackEvent("seek.tap"|"seek.resolved"|"seek.timeout", …)` →
  `Sentry.logger.info` → **Structured Logs (queryable in the logs dataset)**, which
  ALSO leaves a breadcrumb. Now a preview seek session is replayable via
  `search_events(dataset=logs, query="message:seek.*")`. Sentence TEXT is kept out
  of the log (only seg/sentence indices + timings); the text lives in the local
  `window.__seekLog`. RULE: if you want client telemetry queryable after the fact,
  use `trackEvent` (logs), not `breadcrumb`.

**Client seek-debug tooling (instead).** For device debugging of sentence-seek
timing: `src/lib/seek-debug.ts` `logSeek()` keeps a ring buffer at
**`window.__seekLog`** (tap/immediate/deferred/resolve/timeout/scrub-commit) with
the clicked sentence TEXT, the computed seek `target`, the `<audio>` element's
ACTUAL `currentTime`, AND `clip` (see below). Reproduce, then
`copy(window.__seekLog)` (`localStorage.seekDebug='1'` echoes live). The same seek
lifecycle is ALSO emitted as `trackEvent("seek.tap"|"seek.resolved"|"seek.timeout")`
→ Sentry Structured Logs, so on a **preview/prod** session it's queryable via
`search_events(dataset=logs, query="message:seek.*")` (sentence text is kept out
of the log — only indices/timings/clip).

**The `clip` hash closes the ground-truth loop.** `segments[seg].audioVersion` is
content-addressed and EQUALS the Supabase Storage object key:
`audioCacheKey(spokenText, DEFAULT_VOICE, TTS_MODEL)` (see
`src/lib/audio-cache.ts`; `page.tsx` builds it, the TTS route caches under it) →
object `snippet-audio/<hash>.m4a`. The seek log carries it as `clip`, so a seek
record points STRAIGHT at the clip — no manual paragraph lookup.

**GOTCHAS reading these logs back (2026-06-16).** (1) **Brave blocks Sentry** —
Brave Shields lists `*.ingest.sentry.io` as a tracker, so events are created but
never sent (not even `web_vital` on load). The user must drop Shields for the
preview site (or use Chrome) — else Sentry stays empty even though the build is
correct. A durable fix would be Sentry's `tunnel` option (same-origin proxy route)
so ad/tracker blockers can't see sentry.io. (2) **The Sentry MCP can't
read custom log attributes at all** (2026-06-19, superseding the earlier "string
attributes only" note): projection blank, `has:seg`→0, `tags[seg,number]`→null, for
BOTH TS and Python logs. So the MCP was dropped; use the **`/sentry-logs` skill**
(direct Events API) which reads ALL typed attributes — `tags[<key>,number|string]`,
with the **Python aligner under `message.parameter.*`** and the **TS app bare**. The
old `info`-string packing is no longer required for MCP-readability (still handy as a
human-readable summary). See [[reference-sentry-logs]].

**Second triage run (2026-08-01) — top issue was NOT a bug in the feature, but a
MISCLASSIFIED normal state.** `READER-APP-K` was 289 of ~360 prod error events in 14
days (45 distinct audio keys, still firing): `HTTPStatusError: 400` from the aligner's
`storage.get_audio` on the `/align` read-through. PR #288.

- **THE GOTCHA (reusable): Supabase Storage answers a MISSING object with `400` + a
  not_found JSON body** (`{"statusCode":"404","error":"not_found","message":"Object not
  found"}`), **NOT a bare `404`.** So any `if status == 404` miss-check is DEAD CODE and
  the 400 escapes as a real error. It bit `get_audio`; the sibling calls in the same file
  (`get_pcm16`, `alignment_exists`) were immune only because they test `== 200`. **Write
  Storage miss-checks as "not 200" or match the not_found BODY — never status-only 404.**
  The app's TS callers (`getCachedAudio`, `getStoredAlignment`) swallow every error into a
  null miss, so they were never exposed; the raw-httpx aligner was the only caller that
  could leak one.
- **Aligner /align status convention** (set by this PR, keep it): **409** = "not ready"
  (`AudioNotFound` — audio not synthesized yet), **422** = "rejected" (transcript/audio
  mismatch, caps), **500** = a real failure, the ONLY one captured to Sentry. App side,
  `requestAlign` logs `align.request_no_audio` (info) for the 409 instead of warning.
- **WHY the state is normal:** the read-through `/align` fires on a client MISS and the
  reader warms alignment AHEAD of playback, so a paragraph the user hasn't played has no
  audio yet — and each poll minted one error (same key 4–6× within seconds).
- **Triage lesson:** before "fixing" a high-volume issue, check whether the underlying
  state is an expected one being reported as a failure. Two of this run's three biggest
  clusters were classification noise (this one, plus `HTTP 401 GET /app/api/profile` on
  `/app/login` — client calls firing before a session exists).
- **Listing ISSUES (not logs):** the `/sentry-logs` skill's `SENTRY_DEBUG_TOKEN` also
  reads `GET {region}/api/0/organizations/<sentry-org>/issues/?query=is:unresolved&
  statsPeriod=…&environment=…`. `environment=production` vs `preview` matters — half the
  unresolved surface is preview noise. Per-issue events:
  `…/organizations/{org}/issues/{id}/events/` (sample it — the issue TITLE shows only the
  latest event, which made a 45-key problem look like one poison key).

**Prod clip bucket access (verified 2026-06-16).** Clips live in a PRIVATE
**Supabase Storage** bucket `snippet-audio` (NOT GCS) on prod project
`<supabase-project-ref>` ("Reader app"). claude-vps is logged into the Supabase CLI
(`supabase projects list` works), so: `supabase link --project-ref
<supabase-project-ref> -p ""` then `supabase storage cp
ss:///snippet-audio/<clip>.m4a clip.m4a --linked --experimental` (needs
`--experimental`). ~1149 clips. CAUTION: linking points the CLI at PROD — always
pass explicit `--local`/`--linked` so a stray `supabase db …` can't hit prod;
`supabase unlink` when done. Ground-truth: **`scripts/asr-timestamps.mjs
<clip.m4a> --seek <target>`** transcribes to per-sentence timestamps via Vertex
Gemini 2.5 (gcloud-token auth; accepts `audio/mp4`; ~0.2–0.5s precision — a
which-sentence check, not sample-exact; needs REAL speech — silence makes Gemini
echo the prompt).
