# Pairwise test plan — integration preview (PR #248)

> Vehicle: `test/integration-pairwise` (draft PR #248, **DO NOT MERGE**).
> Preview: **https://reader-app-test-integration-pairwise.vercel.app**
> Validate with **Brave Shields DOWN / plain Chrome** (Brave blocks `*.sentry.io` / `*.posthog.com`).
> Accounts: **clovisdebarrosbot@gmail.com** (throwaway — delete/reset freely) · **willianscfa@gmail.com** (owner's real — backup + explicit go before any write).

## ⚠️ Blocker before the marquee groups can run
The preview currently runs **DISABLE_AUTH=true (stubbed `test-user`)**. Fresh-signup, attribution, promo, and two-user sharing tests need **real Google sign-in**. That is PR #244's mechanism and an **operator step**:
1. Set terraform `var.real_auth_preview_branch = "test/integration-pairwise"` and `terraform apply`.
2. Redeploy this branch's preview (env is read at build+runtime).
Route/copy/inbox-UI/listening-only checks (T8, parts of T9) can run on the stub now.

## Features under test
| Key | Feature (PR) |
|---|---|
| **A** | Attribution capture — utm/ref/code → cookie → signup persistence (#240) |
| **P** | Promo + subscription gating — demo-duration override, trial=0, dead/expired/capped codes, tier gating (#243) |
| **R** | Routes — `/passages` `/inbox` `/p` `/i`, legacy 308s, short-id vs uuid, query survival (#241) |
| **I** | Inbox unification — received share = real row, Save/Dismiss, `/i/<short>` recipient deep-link, "from {sender}", archive→To Collection (#242) |
| **S** | Sharing (two-user) — send, push, pending-claim-on-signin (#242) |
| **T** | TTS / refine / listening / playback — audio, highlight, speed, voice (interacts) |
| **U** | Auth/signup/reset — fresh signup provisioning, default-passage seed (#244 enables) |

## Pairwise coverage (all 21 pairs hit by T1–T10)
`A-P`T1,2,3,4 · `A-R`T1,2,8 · `A-I`T1 · `A-S`T1 · `A-T`T1 · `A-U`T1,2,3,4 · `P-R`T3 · `P-I`T10,5 · `P-S`T5 · `P-T`T3,9,10 · `P-U`T3,4,10 · `R-I`T1,5,7,8 · `R-S`T1,7 · `R-T`T8,9 · `R-U`T1 · `I-S`T1,5,6,7 · `I-T`T5,9 · `I-U`T1,6 · `S-T`T5 · `S-U`T1,6 · `T-U`T1

---

## Canonical link shape (on the preview)
Use the **`/app`-prefixed** form (the preview host has no apex rewrite):
`https://reader-app-test-integration-pairwise.vercel.app/app/i/<short>?utm_source=news&utm_campaign=launch&ref=<ref>&code=<code>`
For plain attribution (no deep link) any protected path works: `.../app/?utm_source=...&ref=...&code=...`

---

## T1 — Canonical marketing deep-link signup *(A·R·I·S·U·P·T)*  🔴 needs real auth
**Setup (say "ready T1"):** create promo **P30** (demo=30d, trial=14d, cap 500) + code `welcome30`; ref `refwill`→willianscfa; willians shares passage **X** to clovis's email (pending, short_id `SS`); **delete clovis account**.
**Owner:** logged out, open `.../app/i/SS?utm_source=news&utm_campaign=launch&ref=refwill&code=welcome30` → redirected to Google login → sign in as **clovis** → should land on shared passage X → play ~10s.
**Pass:** passage X opens from the link; audio plays; default onboarding passage also present in Collection.
**I verify (DB/PostHog):** users row → utm_source=news, utm_campaign=launch, signup_ref_code=refwill, **referred_by_id=willians**, promo_code_used=welcome30, **signup_promo_id=P30**, trial_duration_days=14, demo_duration_days=30; promos.redeemed_count +1; share **claimed→materialized** row; `user.attributed` event.

## T2 — Dead promo + valid ref, plain landing *(A·P·U·R)*  🔴 needs real auth
**Setup ("ready T2"):** disable code `welcome30` (or promo `Dead`/`deadcode`); keep ref `refwill`; **delete clovis**.
**Owner:** open `.../app/?utm_source=twitter&ref=refwill&code=deadcode` → login → clovis.
**Pass:** signs in normally to home.
**I verify:** promo_code_used=deadcode but **signup_promo_id NULL**, trial/demo defaults; **referred_by_id=willians** (ref still applies); dead promo redeemed_count **not** incremented.

## T3 — Trial=0 promo → immediate-charge checkout *(P·U·A·R·T)*  🔴 needs real auth + Stripe sandbox
**Setup ("ready T3"):** promo **PayNow** (demo=null, trial=0) + code `paynow`; **delete clovis**.
**Owner:** `.../app/?code=paynow` → login → clovis. Then Settings → add card (Stripe **test** card `4242 4242 4242 4242`).
**Pass:** checkout completes; no free-trial days offered.
**I verify:** trial_duration_days=0 persisted; checkout omits `trial_period_days` (charges immediately); webhook flips payment_status→regular → tier **full**. *Bad path:* card `4000 0000 0000 0341` (charge fails) → payment_status `failure` keeps **full** during dunning.

## T4 — Expired & capped promo / double-redemption *(A·P·U)*  🔴 needs real auth
**Setup ("ready T4"):** promo **Capped1** max_redemptions=1 + code `capped1`; promo **Expired1** (expires_at in past) + code `expired1`.
**Run a:** delete clovis → signup `?code=capped1` → applied (redeemed_count 0→1). **Run b:** delete clovis → signup `?code=capped1` again → now capped: recorded-not-applied. **Run c:** delete clovis → signup `?code=expired1` → recorded-not-applied.
**I verify:** cap atomicity (no over-redemption); expired promo signup_promo_id NULL; promo_code_used still records the typed code each time.

## T5 — Inbox unification UI + archive To-Collection + "from" *(I·S·T·R·U·P)*  🔴 needs real auth
**Setup ("ready T5"):** willians shares **two** passages to clovis (existing account).
**Owner (clovis):** Inbox → two rows meta **"from Willians"**, ⋯ = **Save / Dismiss**. **Save** one (lands top of Collection). **Dismiss** the other (confirm dialog). Open a received passage → reader shows **Save** (not Refine), trash = **Dismiss**, no Share/Edit/Download/Archive. After Save it re-renders as a Collection passage. Then archive a Collection passage → open it → reading view shows **"To Collection"** (restores to top). Play a received/saved passage.
**Pass:** all actions behave; saved dedupe (sharing an identical active row still accepts but discards the copy).
**I verify:** shares materialized rows; archival_status inbox→active (save) / →deleted (dismiss); dedupe; `push.sent` for the shares; (P·I) if clovis is free-tier, received passage has **no** audio/Refine.

## T6 — Push + pending-claim-on-signin *(S·U·I)*  🔴 needs real auth
**Setup ("ready T6"):** **delete clovis**; willians shares a passage to clovis's email → **pending** (no account).
**Owner:** sign in as clovis (fresh) → passage appears in Inbox (claimed on sign-in).
**I verify:** shares pending→materialized on claim; inbox row present; (device) push best-effort.

## T7 — `/i/<short>` non-recipient not-found + recipient open *(I·R·S)*  🔴 needs real auth
**Setup ("ready T7"):** a share `SS` addressed to clovis.
**Owner as willians (NOT recipient):** open `.../app/i/SS` → **"Passage not found"** dialog → OK → home. **Then as clovis (recipient):** same URL opens the passage (works before AND after accepting; dismissed link → not-found).
**I verify:** `share.link_denied` (non-recipient) vs `share.link_opened` (recipient); identical not-found copy for every reason.

## T8 — Route aliases / short-ids / query survival *(R·I·T)*  🟢 runs on stub now
**Owner:** `/app/snippets`→308→`/app`; `/app/shared`→`/app/inbox`; `/app/p/<short>` opens a passage; `/app/passages/<uuid>` opens; `/app/snippets?x=1` → `/app?x=1` (query survives). Open a passage from `/p/<short>` and play.
**Pass:** every redirect one-hop; short-id and uuid both resolve; audio plays.

## T9 — Listening/refine/TTS on renamed routes *(R·T·I·P)*  🟡 stub for basics, real for refine-gating
**Owner:** in a Collection passage under `/passages/*`: play, paragraph highlight follows, cycle **playback speed**, switch **voice** (Settings → Text to speech), **Refine** a passage. Confirm an **Inbox/received** passage's TTS plays (sender-cache hit).
**I verify:** refine hidden for free tier (P·T); audio route unchanged.

## T10 — Subscription tier gating *(P·T·U·I·S)*  🟠 DB-driven on clovis (mine)
**Setup ("ready T10"):** on clovis row set payment_status=none, first_engagement_at = 3 days ago, demo_duration_days=null → tier **free/demo-expired**.
**Owner:** open a passage → **no** mini-player/audio, **no** Refine, demo-expired popup copy. Then I set demo_duration_days=30 → owner reloads → audio **returns** (still demo within 30d). (P·I/P·S) a free-tier clovis can still **receive/save** a share but not listen.
**I verify:** deriveSubscription tiers match; audio/refine gated only for free.

---

## Setup mechanism (how I do it)
- Promos/codes/refs: `supabase db query --linked` against prod (Management API, postgres owner — verified working). All codes stored **lowercase**.
- Delete clovis: Settings → Delete account (owner), or I soft/hard-clear the row on request.
- Shares to clovis: created from willians (needs owner go + backup) **or** inserted directly (I'll state which).
- Verification: DB row reads + Sentry/PostHog events via the `sentry-logs` skill.

## Results matrix (updated live)
| Test | Status | Evidence | Bug/PR |
|---|---|---|---|
| T1 | ⬜ pending | | |
| T2 | ⬜ pending | | |
| T3 | ⬜ pending | | |
| T4 | ⬜ pending | | |
| T5 | ⬜ pending | | |
| T6 | ⬜ pending | | |
| T7 | ⬜ pending | | |
| T8 | ⬜ pending | | |
| T9 | ⬜ pending | | |
| T10 | ⬜ pending | | |
