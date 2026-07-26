# The story of Atrium — a timeline

> Raw material for a blog post. This is a **chronological, sourced** history of the
> reader app that became **Atrium**, and of the unusual way it was built: by a fleet of
> AI worker sessions on a single disposable cloud VM, coordinated by an AI "operator" you
> talk to from your phone.
>
> **Two layers run through every phase.** The *product story* — what the app became,
> where it pivoted, which infra it migrated onto. And the *process story* — the incidents,
> dead ends, and rescues of an AI-built codebase, told in the commit history, the PR
> threads, and the workers' own memory notes. The process anecdotes are collected at the
> end too, so they're easy to grab.
>
> **Citations.** `#NN` = reader-app PR; `op:sha` = operator-repo commit; `[mem: name]` =
> a worker memory file in `.claude/memory/`; `issue #NN` = a GitHub issue. Merge dates are
> from the PRs. Some deliberately-thrown-away work is `CLOSED`, not merged — kept in the
> timeline on purpose.
>
> _Timespan: 2026-05-18 → 2026-07-26 (~10 weeks). ~278 PRs, 779 commits in the app; 148
> commits in the operator repo._

---

## How this thing is built (the setup that makes the rest make sense)

Before the product story, the machine that produced it:

- A single Ubuntu VM on GCP runs **N Claude Code "worker" sessions**, each its own git
  clone under a systemd unit. A separate long-running **"operator"** Claude session —
  reachable from a phone via the Claude mobile app — provisions the box, starts workers,
  and manages secrets. You talk to the *operator* to run the system and to a *worker* to
  do project work. (op README)
- The VM is **disposable**. Anything not pushed to GitHub dies when the box is destroyed —
  code *and* memory alike. The destroy skill warns about both. (op README, "Persistence model")
- Workers run under `--permission-mode bypassPermissions` (a phone UX can't answer a
  prompt per bash call), so a **hard-enforced deny list** is the real guardrail: no
  `git push origin main`, no `gh pr merge`, no `vercel --prod`, no `sudo`. A sentinel
  canary check proves the deny list is live even under bypass. (op README, "Worker permissions")
- **Memory is a first-class artifact.** Each worker keeps notes in `.claude/memory/`; those
  notes are the single richest primary source for this whole timeline. Late in the story
  they were moved *into the repo* so memory edits get code-reviewed like code (#270, op:d67eaa7).

This is why the process story is unusually legible: the workers wrote down what broke and
why, as they went.

---

## Phase 1 — "Reader": a read-it-later clone (May 18–24)

**The product.** It starts life as a Pocket clone called **Reader**: save a link, extract
its title/thumbnail, read it later. The MVP lands the same night the repo is created
(#2, 2026-05-18), followed fast by a read/archive model, swipe-to-archive / swipe-to-delete
(#21), drag-to-reorder (#29), an Archive tab (#26), rich PDF/arXiv metadata (#27), and PWA
installability (#34).

Milestones:
- 2026-05-18 · Repo created; **security audit runs on day one** — `1870453` "address all
  audit findings (Critical, High, Medium, Low)" lands *before* the MVP PR merges.
- 2026-05-18 · MVP of the Reader app (#2). SSRF hardening of the link extractor follows
  immediately (#10: DNS-resolve, IP-pin, manual redirects).
- 2026-05-21 · Server-side link metadata on save (#12).
- 2026-05-23 · Swipe left to delete / right to archive (#21); offline-download feature
  added and then **removed four days later** as premature (#20, #22).
- 2026-05-24 · CI/CD foundation: migrate-then-deploy via GitHub Actions (#24), Terraform on
  CI with GCS remote state (#30).
- 2026-05-24 · PWA installable (#34).

**Behind the glass.**
- The operator infra is being built in parallel the same week: VM provisioning and worker
  systemd units (op:e46297b…), a **deny list for destructive/prod-mutating commands**
  (op:c9b011c, 2026-05-19), and Vertex-AI permissions so workers can call Gemini
  (op:ac33bf3).
- **The `--spawn worktree` dead end.** The operator first tried giving each worker its own
  git *worktree*. Each new worktree triggers a workspace-trust dialog that a headless
  systemd session has no TTY to answer, so spawned sessions died silently ("Remote Control
  disconnected"). Abandoned for `--spawn same-dir`. (op README gotcha #1)
- **jsdom is instant death on Vercel.** Saving a link 500'd every time in production:
  jsdom synchronously `require()`s an ESM-only module and throws `ERR_REQUIRE_ESM` the
  moment a deployed route imports it — fine in local dev, instant crash on Vercel (#18,
  #37). The fix eventually became a rule: **`src/` is entirely jsdom-free, guarded by a
  test** (`no-jsdom-in-src`). (AGENTS.md; [mem: project-snippets])
- A tiny, very-AI-workflow footgun: the first-run git identity used a placeholder email,
  which fails Vercel's "commit author must map to a GitHub account" check and turns every
  PR red on a non-code issue (#40, [mem: project-vercel-commit-author]).

---

## Phase 2 — The TTS pivot: Reader becomes a *listening* app (May 30–31)

This is the hinge of the whole product. On **May 30** it gains text **snippets** (paste
your own text, not just links; #35). On **May 31**, in a single day, it gains a voice —
and quietly stops being a read-it-later app.

- 2026-05-31 · **Text-to-speech proof of concept** with Gemini Flash TTS (#39). Then, the
  same day, an entire audio stack is built on top of it:
  - cache generated audio so repeat plays skip Gemini (#43),
  - stream audio on a cache miss for ~1s to first sound (#45),
  - a **content-addressed** audio URL so the browser caches replays with zero network (#47),
  - a **cross-snippet queue + persistent mini-player** (#48),
  - **paragraph-by-paragraph playback with synced highlighting** (#49).

By the end of May 31 the app has the shape it will keep for the rest of the story: text
in, spoken audio out, the words highlighting as they're read. Everything after this is in
service of that loop.

**Behind the glass.**
- The first mobile-audio bug arrives immediately: audio played from a `blob:` URL won't
  play on mobile (stuck at 0:00); fixed by playing from a direct route URL (#42). This is
  the opening move of a months-long fight with browser audio.

---

## Phase 3 — Making audio actually work on phones (Jun 1–8)

The naive audio path works on desktop and breaks on real devices. This phase is the
cross-platform audio hardening that the listening app needed to be real, plus the first
sharing feature and the telemetry that made later debugging possible.

- 2026-06-01 · **Share links & snippets with other users by email** (#51) — the first
  multi-user feature; a share is a one-time *copy*, claimed on the recipient's next sign-in.
- 2026-06-02 · **The audio format decision that stuck: AAC in fragmented-MP4**, encoded by
  a *vendored WebAssembly build of `vo-aacenc`* (#53). It's the one format that streams on
  iOS 17.1+ (ManagedMediaSource) *and* Android (MediaSource) *and* plays in a native
  `<audio>`. MP3/lamejs is dropped. ([mem: project-audio-player])
- 2026-06-03 · **Gapless queue playback** to fix Android background-audio drops (#54): one
  MediaSource + one SourceBuffer for the whole queue, so the OS never freezes the
  backgrounded page between clips (#55 unifies this across iOS). The root cause was
  *"investigated, not guessed"* — a queued playlist dropped after 2–3 clips once
  backgrounded because *"Chrome opts a page out of freezing only while it is playing
  audio,"* and each per-clip rebuild left a silent gap the freeze slipped into. Shipped
  *"ready for user verification, not 'fixed'"* — real backgrounding can't be reproduced in
  CI. (#54 body)
- 2026-06-06 · **Client instrumentation seam (Sentry)** (#56) — one vendor-swappable
  telemetry seam; later hardened to lazy-load and tree-shake the SDK out of the test build
  (#80), and to fully capture previously-*swallowed* API failures (#59).
- 2026-06-07/08 · Test infrastructure grows up: a P0/P1 test audit removes can't-fail
  assertions (#66), **parallel Playwright** with per-worker DB isolation on a prod build
  (#78), and a post-merge release pipeline that deploys, verifies, and **auto-rolls-back +
  files an incident issue** on failure (#74).

**Behind the glass.**
- A note that shaped later strategy: a research spike asked whether moving the UI off the
  browser DOM onto a direct-pixel renderer (Flutter/canvas) would fix the audio pain. The
  **decisive finding, and the reason it was shelved (2026-06-08):** on the web, *audio is
  orthogonal to the render layer* — every web renderer calls the same browser audio
  primitives, so a renderer swap fixes nothing. Only going fully native changes the audio
  story. ([mem: project-post-html-ui-stack-spike])
- **A Supabase CLI bump silently broke *all* CI.** A release (~v2.10x) stopped granting
  DML to PostgREST roles on a fresh stack, so every UI test failed with "test-user-w0 not
  found" — regardless of what the PR changed. Last green run: 2026-06-07. Fixed by explicit
  `GRANT`s in `seed.sql` (#90). Two workers independently hit and fixed it. ([mem:
  project-supabase-grants-regression])

---

## Phase 4 — Refinement, notifications, and words that follow the voice (Jun 10–15)

- 2026-06-10 · **Refine-with-LLM** (#87): a Gemini pass that cleans pasted text for
  speech — the groundwork traced back to real "gwern-paste" artifacts (drop-cap letters
  split off, CSS leaking in from a site's copy handler). ([mem: project-snippet-paste-artifacts])
- 2026-06-14 · **Spoken-sentence highlight + continuous follow-scroll** (#96): the sentence
  being spoken lights up and the view eases to keep it ~¼ down the screen. Because Gemini
  TTS returns audio but **no word timestamps**, the active sentence is *estimated* from
  per-paragraph progress, weighted by sentence length. (This estimate-vs-real-timestamps
  gap becomes the entire next phase.)
- 2026-06-14 · **Web Push for incoming shares** (#94); **confirm-before-delete** (#97);
  restore-from-archive lands the item at the top (#98).
- 2026-06-15 · Notifications get per-type settings and a pre-permission explainer (#99),
  change-gated Save + opt-in telemetry (#100).

**Behind the glass.**
- **A failure that reached a real user and left no trace.** *"A Brazilian iOS user hit a
  red error … and nothing landed in Sentry."* The refine-stream failure surface was a
  telemetry blind spot — errors *after* a 200 response never reached the server error hook,
  and the client catch never captured — so a network drop mid-download of the ~70s refine
  stream vanished silently. The fix made saves durable server-side and added capture at
  every hop (#93). A recurring shape in this codebase: the bug is a *swallowed* error, and
  the real work is making it visible.
- **The placeholder-VAPID prod incident.** Share push notifications silently created *zero*
  subscriptions for *everyone*. The prod `VAPID_PUBLIC_KEY` secret had been wired to the
  literal placeholder `<PUBLIC_KEY>` — non-null, so it passed the client's null check, then
  `atob()` threw on the angle brackets inside a swallowed `try/catch`. Fixed and instrumented
  in #102; guarded thereafter by an `isValidVapidPublicKey` check on both the serve and
  subscribe paths. (#102; AGENTS.md "GOTCHA — VAPID key must be VALID, not just present")

---

## Phase 5 — The Great Redesign: Reader → Atrium (Jun 15–29)

The app gets a soul and a name. Rather than iterate the existing UI, the team runs a
**four-way design bake-off**: four full prototype implementations, one PR each, each its own
complete "brand world" (name, wordmark, palette, type).

- 2026-06-15 · Four prototypes ship as throwaway PRs:
  - **Lectern** — classic library, brass serif (#103, CLOSED),
  - **Atrium** — modern gallery, limestone/clay (#104, CLOSED),
  - **Carrel** — a study desk / instrument with a waveform seek bar (#105, CLOSED),
  - **Galley** — *the deliberate opposite*: stark brutalist mono, black/white/red, zero
    radius, no warmth (#106, CLOSED).
  The brief locked a few things first: a "warm, serious gentleman's-reading-study" soul
  (not cozy-cottage), **listening-first** as the hero differentiator, a single warm theme,
  and a *merged* library that kills the links/snippets tab split. ([mem: project-ui-revamp-exploration])
- 2026-06-15 · **Atrium is chosen** and iterated as `proto/atrium-v2` (#107, CLOSED).
- 2026-06-16 · **Atrium v2 ships to production** (#108): warm paper `#fdfaf7`, graphite
  `#262219`, a single bronze accent, Inter + Source Serif, 2px corners, a bottom tab bar
  (Collection / Inbox / Archive / Settings), the docked player scoped to the reading
  screen. A "labels-only" reskin: "Article" = link, "Passage" = snippet, "Collection" =
  home. ([mem: project-atrium-v2-redesign])
- 2026-06-22 · **Brand identity — "The Light Well"** (#156): a graphite frame around a
  bronze core (an atrium oculus seen from above) replaces the old blue "Reader" mark across
  logo, PWA icons, favicon, and OG card. The owner picked it from three rendered directions
  after first choosing a different one, then switching once he saw it built. ([mem:
  project-brand-identity])
- 2026-06-29 · The Atrium design system is pushed to claude.ai/design as a synced project
  (#175).

**Behind the glass.**
- The prototypes were built against a shared *mock* harness (network latency, streaming
  refine, TTS timing faithfully simulated), and screenshotted from a **prod build, never
  `next dev`** — the dev server is too flaky under Playwright on this VM for reliable
  capture, a recurring theme. ([mem: project-ui-revamp-exploration], [mem: feedback-local-devserver-flaky])
- One requirement turned out to be a *misread of the prompt*: a "30-day share TTL" the
  workers started designing was actually the owner asking for a longer GCS signed-URL
  lifetime — a different, infra-only task. Caught and dropped during round 2. ([mem:
  project-ui-revamp-exploration])

---

## Phase 6 — The forced-alignment saga (Jun 18–22)

The densest, messiest, most instructive stretch. The estimated highlight from Phase 4 was
"good enough" but visibly *wrong* — the highlight would ride a character-count guess, then
jump when reality arrived. Fixing it properly meant building a real speech-alignment
service and then fighting a cascade of streaming, caching, and cloud-deploy bugs.

- 2026-06-18 · Forced-alignment PoC + service spec land as reference (#111).
- 2026-06-19 · **Phase 1: a Python forced-aligner** (`services/aligner/`, #112). It aligns
  the *known transcript* to the *generated TTS audio* to produce real ~16ms per-sentence
  timestamps, using an int8 `WAV2VEC2_ASR_BASE_960H` model — chosen specifically because
  it's MIT-licensed, *never* `MMS_FA` (which is CC-BY-NC). A single-source segmentation pass
  emits both the aligner's char offsets and the client's word counts so spans and timestamps
  can't drift. ([mem: project-forced-alignment])
- 2026-06-20 · **Phase 2: streaming alignment** (#118) — the cold path upgrades *during*
  the first play instead of after it.
- 2026-06-21 · A cluster of design bugs is filed and worked, all at once:
  - **issue #128** — the highlight/scrubber ride the estimate then visibly *shift* when
    alignment lands, with no loading affordance. Fix: withhold estimated scrubber markers
    and show `--:--` until a paragraph "settles" (#133).
  - **issue #129** — a wrong/short alignment makes the highlight race ahead into silence.
  - **issue #130** — scrubber/highlight desync and a frozen, unrecoverable player when
    scrubbing/pausing mid-play; eventually closed by rebuilding playback as an **XState
    machine** (#145).
  - **issue #131** — the aligner *cold-starts* on session-start bursts even with
    `minScale=1`, because Cloud Run doesn't keep a no-traffic tagged revision warm. (#132)
- 2026-06-21/22 · The delivery mechanism is unified onto one streaming path (#127, #140),
  with progressive-trust markers and a live marker stream replacing the earlier Supabase
  Realtime path (#141, #149, #151).
- 2026-06-22 · **Co-locate synth with alignment** (#146): move Gemini synthesis *into* the
  aligner so synth + forced-alignment + fMP4 encode happen in one process, relayed through
  Vercel.

**Behind the glass — this is where the best anecdotes are.**
- **An entire architecture was proven impossible and abandoned.** The plan for true live
  alignment was a "streamed tee": stream the TTS bytes to the client and to the aligner at
  the same time. It was killed by a hard platform fact — **Vercel buffers outbound request
  bodies** — proven from the aligner's own logs, which showed the alignment stream only
  *starting* at synth *end*. The tee (#144) was closed as superseded; the co-located
  approach (#146) replaced it. ([mem: project-full-streaming-clip])
- **The Cloud Run traffic-pinning footgun cost two follow-up PRs.** A plain `gcloud run
  deploy` lands the new revision at **0% traffic**, so the freshly-deployed aligner 404'd in
  production — the deploy log said it plainly: *"revision [aligner-…] has been deployed and
  is serving 0 percent of traffic."* The service pins traffic by revision name (so
  no-traffic preview deploys can't hijack prod), and a plain deploy doesn't override that
  pin, so the live deploy has to *re-pin* traffic to the new revision (#120). Then the
  re-pin step itself crashed a terraform apply and needed its own fix (#138). (issue #120;
  [mem: project-forced-alignment-streaming])
- **The iOS de-risk that needed no iOS device.** Co-locating synth meant a *second* encoder
  (in the aligner) now producing the audio bytes iOS has to play. To guarantee it wouldn't
  break iOS, the workers proved the two encoders produce **byte-identical** output — and
  found the sole source of non-determinism was `mp4-muxer` stamping `Date.now()` into the
  MP4 header. Pinning that (`withPinnedCreationTime`) plus a golden byte-for-byte test meant
  the aligner could shell out to the *same* WASM encoder and the audio cache needed no
  version bump. The make-or-break iOS risk was retired entirely on the Linux VM. ([mem:
  project-colocate-synth-align])
- **A bug only a real browser could catch, twice over.** The co-located aligner silently
  fell back to local synth on every clip because its image needed `google-auth[requests]`,
  not bare `google-auth` — invisible to unit tests (they mock token minting) and to CI
  (torch-free job installs a hardcoded list, not `requirements.txt`); diagnosed only from
  Sentry preview logs (#152; [mem: project-colocate-synth-align]).
- **A terraform gate lesson.** A project-level IAM grant placed under an already-true flag
  broke every prod apply, because the CI service account can't `setIamPolicy`. The fix was
  to gate it behind a *new* default-false flag the operator applies out-of-band — "don't
  gate project-IAM grants on an already-true flag" (#152).

---

## Phase 7 — Infra migrations and polish (Jun 20 – Jul 8)

With the reading loop working, the app pays down infrastructure and sharpens the feel.

- 2026-06-20 · **Direct-Postgres data path** (#121): replace the supabase-js/PostgREST HTTP
  hop with a pooled direct `pg` connection, reclaiming ~150–300ms per call. Storage stays on
  supabase-js. A parity test guards the swap. ([mem: project-direct-pg])
- 2026-06-22 · **Continue-from-last-sentence** resume in the reading view (#155).
- 2026-06-23 · **Instant passage overlay** (#161): tapping a passage no longer navigates —
  a client overlay renders from data the home list already holds, with the URL updated via
  native `pushState`. Measured ~70ms vs ~126ms for the old route. ([mem:
  project-instant-passage-overlay])
- 2026-06-23 · **Haptics** — a soft/medium/hard vocabulary and a global tap listener (#160).
- 2026-06-25 · **Offline download** returns, properly this time: a passage cached via the
  Service Worker + Cache API for fully-offline reading, playback, and highlight (#168, #171).
- 2026-07-03 · Aligner scaled to zero at idle (#176).
- 2026-07-08 · **Desktop layout on the unfolded Fold** (#189); first-render declutter —
  install prompt after first pause, notifications moved to the Inbox (#190).

---

## Phase 8 — Accessibility (Jul 5–11)

A deliberate, honest accessibility push — including an audit that told the truth.

- 2026-07-05 · **Accessibility audit** (#179, docs-only). Verdict, in the workers' own
  words: *"partially usable, NOT yet marketable as accessible."* It found blockers an
  automated scanner can't — an unnamed modal that doesn't move focus, no `aria-live` for
  playback state — and explicitly warned that a clean axe run doesn't mean accessible.
  ([mem: project-accessibility-audit])
- 2026-07-05 · **Audit fixes** (#181): a shared focus-trap primitive across every modal,
  keyboard-operable reading paragraphs, skip links — all findings except contrast (an owner
  design call).
- 2026-07-08 · **Single-stop Collection cards** from a TalkBack walkthrough (#191).
- 2026-07-11 · **Focus-driven screen-reader experience** for the reading screen (#192), a
  screen-reader lead-in beat before playback (#201), and a real TalkBack device demo
  recorded for the landing page (#202).

**Behind the glass.**
- The audit is a small proof that the AI workers were allowed to deliver an unflattering
  finding rather than a green checkmark — *"don't trust the scanner here"* is exactly the
  kind of thing a changelog would sand off.
- **A screen-reader bug chased into browser-engine source.** On device, TalkBack recited a
  passage as *"start 18 pixels color…"* — reading out CSS. The fix (#192) was found by
  tracing through TalkBack's source, the Chromium accessibility bridge, and Blink to a
  one-line cause: an off-screen shadow element needed **`font-size: 0`**, because *"Blink
  serializes `kFontSize` only for a non-zero `SpecifiedFontSize()`."* Several rounds of
  device testing (13–14) to get there.
- **The landing demo used a real Orca screen-reader session**, externally rated 10/10, and
  exposed a subtle bug: React was re-committing a byte-identical HTML node on every
  highlight flip, which *"made Orca drop its locus of focus"* — fixed by isolating the
  rendered paragraph (#188). Captions were acoustically word-aligned with faster-whisper
  because Gemini's guessed timings *"drifted ~2s."*

---

## Phase 9 — Going to market (Jul 7–26)

The last stretch turns a working app into a product: a landing page, ways to get content
in, analytics, legal, payments, pricing, and a lot of surface for other AI agents to plug
into.

- 2026-07-07 · **Save-links gated behind a Settings toggle, default OFF** (#182) — a quiet
  but real product decision to lead with *passages*, not saved links.
- 2026-07-07 · Landing page design pass — demos first (#185, #188).
- 2026-07-09 · **Remote MCP connector** (#193): say "save this passage to Atrium" to Claude,
  ChatGPT, or Gemini and it lands in your account. Full OAuth 2.1, delegated to the OSS
  `@mcpauth/auth` library rather than a vendor, reusing the existing Google login. ([mem:
  project-mcp-connector])
- 2026-07-11 · **PostHog product analytics** behind the same telemetry seam as Sentry (#203),
  privacy-locked (no autocapture, identify by internal UUID only).
- 2026-07-14 · **Legal artifacts + self-serve account deletion** (#222): the app *"had no
  legal documents anywhere,"* which Google OAuth requires. Public Privacy Policy + Terms
  with the facts centralized in one module, governed by **Brazilian law (LGPD)**, and a real
  cascade-delete endpoint *"rather than promising something that doesn't exist"* — prose
  *"drafted, not lawyer-reviewed."*
- 2026-07-15 · **Stripe subscriptions + tier gating** (#230), preceded by migration-first
  schema PRs and Secret-Manager plumbing (#228, #229), and a preview-webhook relay so
  sandbox Stripe events reach preview deploys (#236, #237).
- 2026-07-16 · **Custom domains as IaC** — `atrm.app` and `atriumreader.app` 308-aliases,
  DNS zones in terraform (#238) — atop the earlier `atriumreader.com` prod domain (#173).
- 2026-07-18 · **A pricing reality check.** A cost model found the app costs **~$0.07 per
  listened minute** (≈90% of it TTS, *"measured empirically: our prod project bills ~48
  audio tokens/sec … 2× the commonly-cited 25"*) and that the then-price of **$3.99 was
  underwater for every persona** (*"median margin ≈ −492%"*). Recommendation: reprice to
  ~$11.99 with a 300-min/mo quota, make TTS unit cost the top engineering priority, and
  *"never offer unlimited (heavy tail)"* (#245). Acted on: repriced to **$9.99 / R$14.99**
  (#257, 2026-07-20). A related preview experiment swapping to a cheaper non-preview TTS
  model (half the token price, and the bucket Google will actually raise quota on) was
  evaluated and closed (#251, CLOSED).
- 2026-07-20 · Capacity model: the current config supports ~63–219 concurrent cold
  listeners, first bottleneck the aligner Cloud Run (#250); the aligner's max instances were
  raised 5→50 (#252) to widen it.
- 2026-07-24 · **Lists** — a third Collection card type grouping Articles and Passages (#261).
- 2026-07-25 · **Agent Skills + expanded MCP surface** for zero-context bulk import (#264,
  #269): the connector goes from "save one thing" to a full read/write surface an agent can
  drive to import a whole book without the content ever passing through a model's context —
  `begin_import_session` mints a *"30-min sealed HMAC credential"* so the book text is
  streamed straight to storage, and disconnecting instantly revokes it. Notably, URL import
  accepts raw text/markdown only — *"HTML is rejected with a teaching error … Deliberately
  NO HTML crawling"* — and `save_link` was *removed* from the agent surface entirely.
- 2026-07-26 · A **security sweep** whose own verdict was *"the codebase is in good shape …
  No SQL injection, XSS, share IDOR, or secrets in code/CI"* — while still patching a
  vulnerable `@auth/core` and `undici`, an unscoped push-DELETE, unbounded TTS input, a
  preview TTS route missing its tier gate, and an IPv6 link-local SSRF gap (#278). It
  *deferred* the `next` framework advisories to a dedicated upgrade PR (unreachable via
  `next/image`, which is unused). Plus a Stripe webhook **ordering guard** so out-of-order
  events can't clobber subscription state (#276, #277). The last commits in the window;
  1396 tests green.

**Behind the glass.**
- **The OAuth debugging saga (#196–#200).** Getting the MCP connector to actually connect
  from Claude took a five-round chase, and the throughline is brutal: the local test harness
  kept *masking prod-only bugs*. `DISABLE_AUTH` stubs hid a signed-out 500 (#198); scripted
  probes that all sent a public client hid the confidential-client "Client not found" path
  (#199); and — the standout — **`fetch()` doesn't enforce CSP `form-action`, only a real
  browser does**, so every scripted e2e passed while the real consent redirect hung after
  "Allow" (#200). Repeatedly, the fix was "simulate the client's *full* chain in a real
  browser," not the convenient shortcut. ([mem: project-mcp-connector])
- **A stray Vercel project the deny list couldn't stop.** An unlinked `vercel --yes` in a
  fresh worker clone doesn't *link* a project — it *creates* one named after the current
  directory, git-connects it, and then stamps a red failing status on every PR. It happened
  more than once (a `marketing-attribution` project on 2026-07-16; an `agent-skills` project
  on 2026-07-25). The deny list can't express "refuse to auto-create," so the fix was a
  **PATH shim** that makes the `vercel` binary refuse to run in an unlinked directory
  (op:30ec767). Cleanup of the stray project is owner-only. ([mem:
  feedback-vercel-cli-autocreates-project]; reader `e982141`)
- **A manual pairwise test campaign.** Before the go-to-market integration merged, the owner
  ran a by-hand test pass on a phone while a worker orchestrated the backend: 21/21 feature
  pairs, **7 bugs found and fixed**, all on one canonical integration branch (#248). ([mem:
  project-pairwise-testing-playbook])

---

## The operator's own evolution (a parallel track, May–Jul)

The machine that builds the app kept learning too. Worth its own short arc:

- 2026-05-19 · Deny list for destructive/prod-mutating commands (op:c9b011c); worker debug
  permissions (op:d36141d).
- 2026-05-20 · **Claude OAuth is deliberately *not* persisted** across VM recreations —
  workers need a fresh interactive login for the workspace-trust dialog anyway, so the
  credential secret was removed (op:a2dd4b5, README gotcha #5).
- 2026-05-23 · Worker memory propagation across clones and on-destroy merge (op:932d7c1).
- 2026-06-19 · **Read-everything, write-nothing-unreviewed** hardening: workers get a
  *read-only* Sentry debug token (verified read-200 / write-403) and Cloud Run log viewers,
  replacing a write-capable token (op:ce7dfa6, BACKLOG §4).
- 2026-07-12 · VM upgraded to `n2-standard-4` with nested virtualization for Android
  emulation (op:3af6def).
- 2026-07-13 · The worker prompt gains an explicit **"the box is shared — other agents are
  here"** warning (op:b4baaf1) — the same lesson the memory files keep relearning: don't
  kill a port or `git add -A` a tree you don't own.
- 2026-07-25 · **Memory moves in-repo** (op:d67eaa7 / #270): worker notes now live at
  `.claude/memory/`, branch-versioned, so memory edits ride the feature PR and get reviewed
  like code. `main` becomes the vetted memory. Plus **Mac worker/operator modes** for local
  sessions with the same credentials (op:2aee627, op:261abb7).

The through-line of the operator repo's README is a section titled **"Gotchas (lessons
learned the hard way)"** — the disposable box turned every operational mistake into a
written-down rule.

---

## The strongest anecdotes, collected (for the post)

Ranked roughly by how well they carry the "AI workers on a disposable box" theme:

1. **The architecture that couldn't exist.** Live TTS-to-client-and-aligner streaming was
   designed, attempted, and *proven impossible* because Vercel buffers outbound request
   bodies — caught from the aligner's own logs. Abandoned for co-located synth. (#144 CLOSED,
   #146; [mem: project-full-streaming-clip])
2. **iOS risk killed without an iPhone.** Two encoders made byte-identical output after
   pinning a single `Date.now()` in the MP4 header — the make-or-break iOS compatibility
   question answered entirely on a Linux VM with a golden test. (#146; [mem:
   project-colocate-synth-align])
3. **The placeholder that silenced push for everyone.** `<PUBLIC_KEY>` passed a null check,
   `atob()` threw inside a swallowed catch, zero subscriptions, silently, in prod. (#102)
4. **The test harness that kept lying.** Five MCP-OAuth rounds where `DISABLE_AUTH` stubs
   and `fetch()`-based e2e masked prod-only bugs — capped by "`fetch()` doesn't enforce CSP
   `form-action`, only a real browser does." (#196–#200; [mem: project-mcp-connector])
5. **A screen-reader bug chased into Blink source.** TalkBack read a passage aloud as
   *"start 18 pixels color…"* — reciting CSS. The one-line fix (`font-size: 0` on an
   off-screen shadow node) was found by tracing through TalkBack, the Chromium a11y bridge,
   and Blink's serialization rules. (#192)
6. **A silent failure that reached a real user.** A Brazilian iOS user hit a red error and
   *"nothing landed in Sentry"* — the refine-stream failure surface was an un-instrumented
   blind spot. The fix was mostly about making the invisible visible. (#93)
7. **A CLI bump that broke all CI for four days.** A Supabase CLI release stopped granting
   DML to PostgREST roles; every PR failed identically until GRANTs were added to seed.sql.
   (#90; [mem: project-supabase-grants-regression])
8. **The stray Vercel projects the deny list couldn't stop.** Auto-created twice by an
   unlinked `vercel --yes`; fixed with a PATH shim, not a permission rule. (op:30ec767;
   [mem: feedback-vercel-cli-autocreates-project])
9. **The Cloud Run 0%-traffic trap.** `gcloud run deploy` lands new revisions at 0% traffic;
   the aligner 404'd in prod, and the re-pin fix then crashed a terraform apply. (#120, #138)
10. **A day-one security audit and an honest accessibility audit.** The workers shipped
    "address all audit findings" before the MVP merged (`1870453`), and later shipped an
    audit that said the app was *"NOT yet marketable as accessible"* rather than a green
    check (#179).
11. **The design bake-off with a deliberate opposite.** Four full brand-world prototypes
    including a brutalist "Galley" built specifically to be the anti-Atrium — thrown away on
    purpose once Atrium was chosen. (#103–#107)
12. **Memory as reviewable code.** The decision that worker notes should ride the PR and be
    reviewed like code — because on a disposable box, "unpushed memory dies exactly like
    unpushed code." (#270; op README)

---

_Compiled by a worker session on branch `docs/story-timeline`, from both repos' git history,
the GitHub PR/issue record, and the `.claude/memory/` notes. Sourcing details in the PR
description. No specific infrastructure identifiers or secret values are included by design._
