---
name: project-copy-link-shares
description: "Copy link (PR #283 + migration #282): claimable template shares (status 'link'), multi-claim /i/<short>, lazy per-user referral codes; gotchas: partial-index ON CONFLICT, clipboard perms in Playwright"
metadata:
  type: project
---

Copy link in the ShareSheet (owner decisions 2026-07-31): copies
`https://atrm.app/i/<short>?utm_source=share&utm_medium=copy_link&ref=<code>`.

**Model:** a TEMPLATE share row — `status='link'`, `recipient_email NULL`,
`source_row_id` = the sender's row (FK-less) — is minted/reused per (sender,
source row, item_type) by `createLinkShare`; repeat taps RE-SNAPSHOT the
payload (post-edit copies share current content). Any signed-in opener of
`/i/<short>` claims their OWN copy: `resolveLinkTemplate` in `shares-db.ts`
find-or-creates a child `received` share (`link_share_id` → template) and the
normal materialize path runs. **Multi-claim is an owner-approved reversal** of
the earlier no-claim-by-anyone ruling, scoped to copied links only — addressed
email shares stay strictly recipient-only. **The sender claims too** (owner
ruling after preview testing: a self-share lands in the INBOX like any claim;
dedupe-on-save keeps saving it a no-op — do NOT special-case the sender to
their source row). `source_row_id` exists only for template reuse.
Signed-out opener: proxy captures attribution → login → post-auth return to
`/i/<short>` claims (no provisionUser change needed).

**Back-nav after a link landing (owner bug report):** browser-back from the
claimed passage lands on the `/login?callbackUrl=…` history entry. Signed-in
`/login` visits now go HOME (`signedInRedirectTarget` in
`src/lib/login-redirect.ts`, unit-tested) — honoring the callbackUrl would
forward-loop the user back to the passage; the MCP OAuth authorize resume
(`/api/oauth/*` callback) is the one exception. bfcache restores skip the
server render entirely, so `LoginBackGuard` reloads on persisted `pageshow`.

**Round 2 (real-user repro, Chrome-iOS):** the redirect fix wasn't enough —
Sentry showed her back-target `/login` server-rendering with NO session cookie
48s after an authed passage render (issue "401 GET /api/profile", culprit
/app/login — that 401 fires on EVERY signed-out login view; useful as a
session-presence probe). STRUCTURAL fix (owner ruling "back → Inbox"): `/i`
lands inbox passages on `/inbox?open=<rowId>`; `SharedList` opens the reader
as the OVERLAY (strips the param via replaceState, then pushState) so Back
closes to the Inbox without touching any server route or session. Accepted
(saved) rows keep the direct `/passages/<id>` route (`resolveShareShortId`
returns `inbox: boolean`); signed-in `/login?callbackUrl=/i/*` → `/inbox`. If
"spontaneous logout on iOS WebKit" recurs elsewhere, dig at the cookie.

**Sheet UX (owner ruling):** copied state = button label "Copied" + ✓ icon
only — no extra confirmation line under the button.

**Referrer:** users had NO ref codes; `getOrCreateReferralCode` lazily mints a
random lowercase 8-char code into the EXISTING `referral_codes` table on first
copy — signup attribution (`ref` → `referred_by_id`) needed zero pipeline
changes. Ref is best-effort in `POST /api/shares/link`: mint failure still
returns a working link. `utm_source=share` (vs operator links' `ref`).

**Gotchas:**
- ON CONFLICT against a PARTIAL unique index needs the predicate:
  `on conflict (link_share_id, recipient_user_id) where link_share_id is not
  null do nothing` — without the `where` PG can't pick the index.
- Playwright clipboard: `test.use({ permissions: ["clipboard-read",
  "clipboard-write"] })` scoped to the describe, then
  `page.evaluate(() => navigator.clipboard.readText())`.
- `getRecentRecipients` must filter `recipient_email is not null` or template
  rows surface as a null chip.
- Widening the shares `status` CHECK reuses the lists-migration do-block
  pattern (constraint looked up via `pg_get_constraintdef`).

Relates to [[project-attribution-capture]], [[project-sharing]],
[[project-security-conventions]].
