---
name: reference-capture-landed-ui
description: Reliable pipeline to screenshot the LANDED app UI (incl. audio/highlight + login) for docs — prod build + DISABLE_AUTH + seed + stub /tts
metadata: 
  node_type: memory
  type: reference
  originSessionId: 3d6a4004-56a2-4b44-8642-31591f9fbc43
---

How to capture the **real landed UI** (off `main`) for docs/design work, at the
**344px Fold-closed cover screen** (DPR 2 → 688×1690 PNGs; proto shots used this).
Used for PR #117 (refreshing `docs/atrium` for the shipped Atrium v2).

**Stack:** lean Supabase (this VM can't run multiple full stacks — start with
`supabase start -x storage-api -x imgproxy -x studio -x edge-runtime -x logflare -x vector -x supavisor`;
storage *schema* stays enabled, only the containers are excluded). Write
`.env.local` + `.env.test` with the printed keys (API on the worker's `:54401`-ish
port). **Serve a PROD build, not `next dev`** (dev cold-compile races break
multi-step Playwright): `npm run build` (with `NEXT_PUBLIC_SENTRY_DISABLED=1`) →
`DISABLE_AUTH=true npx next start -p 3000` (run via `run_in_background:true`, NOT
`&`; and never `pkill -f 'next…'` from the launching shell — the pattern matches
its own command line and SIGKILLs the launcher; use `ps -eo pid,args | grep '[n]ext'`).

**Seed** realistic content directly: `docker exec -i <supabase_db_…> psql -U postgres
-d postgres < seed.sql` (no local `psql`/`PIL`/full `ffmpeg` on this VM; the
Playwright-bundled ffmpeg can't decode m4a). The merged Collection sorts by
`collection_position` ASC (smaller = top) — set it explicitly. For reading shots,
DON'T start a Passage's `body_markdown` with an H1 that duplicates the title (the
reading view renders the title separately → duplicate heading).

**Audio / highlight shots (the hard part):** stub the TTS route with the existing
silent clip — `page.route(/\/api\/snippets\/[0-9a-f-]+\/tts/, r => r.fulfill({status:200,
contentType:'audio/mp4', body: fs.readFileSync('tests/integration/ui/fixtures/silence.m4a')}))`.
The REAL player + REAL sentence-highlight loop then run. Place the highlight on a
chosen sentence by **tapping its `[data-sentence]` span** (the app's own
override/postSeekHold pins it); wait for `[data-active-sentence="true"]` and for the
`seek-rendering` pill to detach. Tapping a link sentence: click its plain text via
`mouse.click(box.x+18,…)`, not the `<a>` (which navigates away). Quirk: the gapless
engine treats the ~0.5s silence clip as tiny auto-advancing clips, so the docked
player's time reads `0:00` — cosmetic; the highlight + "reading aloud" state are real.

**Login shot:** `/login` redirects to `/` under DISABLE_AUTH (stub session). Capture it
from a SECOND transient server started WITHOUT `DISABLE_AUTH` (`AUTH_GOOGLE_ID/SECRET=dummy`)
on another port — it renders the sign-in page (signIn only fires on click).

**Highlight shots (refinements, PR #158):** the `?play=1` autoplay is BLOCKED in headless
chromium without a gesture → no `data-active-sentence` ever appears. Launch with
`args:['--autoplay-policy=no-user-gesture-required']` AND start audio with a real
`snippet-play` button `.click()` (a gesture). To pin the highlight on a SPECIFIC sentence
(e.g. one containing a link), **pause first** (audio keeps auto-advancing past a tapped
sentence otherwise), then click the sentence's FIRST line-rect: `span.evaluate(el =>
el.getClientRects()[0])` and `mouse.click(rect.x + min(rect.w*0.3,60), rect.y+rect.h/2)` —
clicking the locator's full bounding box hits a neighbour sentence (inline wrap) or the `<a>`.

**Settings shot gotcha:** headless chromium reports `Notification.permission='denied'`, so
Settings renders the amber "Blocked in device settings" recovery box instead of a clean
toggle (`grantPermissions(['notifications'])` does NOT fix it). Override via
`addInitScript` defining `window.Notification` with `permission:'default'` → clean
never-asked toggle, no warning (the documented `notification-prompt.spec` stubbing pattern).

**No Collection-loading shot:** there is NO `loading.tsx` for the home/Collection
`(tabs)/page.tsx` route — only `snippets/[id]`, `(tabs)/{shared,archive,snippets}` have one.
A Collection skeleton doesn't exist to capture.

**Reusing a foreign running stack:** if another worktree left a healthy stack on this $PWD's
port block (project-id mismatch → `supabase status` 404s), set `project_id` in (the
assume-unchanged) `supabase/config.toml` to the running stack's id (from
`docker ps | grep supabase_db`), then `supabase status` prints its `PUBLISHABLE_KEY` /
`SECRET_KEY` / `DB_URL` for `.env.local`/`.env.test`. Taking down a stack you didn't start
is auto-mode-DENIED (shared-infra) — reuse, don't kill.

**Playwright from /tmp fails** (`ERR_MODULE_NOT_FOUND` — ESM ignores `NODE_PATH`):
put the capture `.mjs` INSIDE the repo, run `npx playwright install chromium` first,
then delete the scratch script (don't leave it for another agent's `git add -A`).
QA every shot through `interpret-screenshot-with-gemini` (its play/pause icon reads
are unreliable; verify player state programmatically via `[data-testid="player-audio"]`).

Landed-design facts confirmed during capture: accent bronze `#a75e0c`, paper
`#fdfaf7`, ink `#262219`, lamp highlight `rgba(167,94,12,.2)` (no underline/ring);
masthead "Atrium · {Section}". **Rename now DONE** (PR #156): login shows the "Light
Well" mark + **Atrium** wordmark + tagline — the earlier mid-rename "READER" sign-in is
gone. The shipped Atrium-v2 design docs now live in **`docs/atrium-v2/`**
(DISCOVERY.md + IMPLEMENTATION.md + shots/, PR #158); identity in `docs/identity/`.
See [[project-atrium-v2-redesign]] [[project-brand-identity]]
[[feedback-local-devserver-flaky]] [[feedback_token_efficient_images]].
