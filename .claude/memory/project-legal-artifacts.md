---
name: project-legal-artifacts
description: Where the Privacy Policy + Terms live, how they stay accurate, and the self-serve account-deletion feature (PR #222)
metadata:
  type: project
---

**PR #222** (`feature/legal-artifacts`). The app had NO legal docs (none in-app,
none on landing, none linked at sign-in). Added **Privacy Policy** + **Terms of
Service** and a **self-serve account-deletion** feature.

**Where they live / how to keep them accurate:**
- Public app routes: `src/app/privacy/page.tsx`, `src/app/terms/page.tsx` (server
  components, NO `auth()` call → publicly reachable signed-out from `/app/login`
  AND signed-in from Settings). Shared chrome: `src/components/LegalDocument.tsx`.
- **Facts are centralized in `src/lib/legal.ts`** (entity, contact, jurisdiction,
  effective date, `SUBPROCESSORS[]`). Change a fact THERE, not in the prose. The
  prose interpolates the constants. `tests/unit/legal.test.ts` guards the values +
  the required surfacing.
- **Canonical URLs are the bare apex** `atriumreader.com/privacy` + `/terms`:
  `next.config.ts` redirects them into `/app/*` (permanent), mirroring the legacy
  `/login → /app/login` map. These are what to register with Google + link from
  landing. Redirect guard in `legal.test.ts`.
- **Surfaced at:** login fine-print consent line (Google OAuth REQUIRES a
  reachable, linked Privacy Policy), Settings → About, landing footer.
- **Docs are grounded in the REAL data inventory** (Google OAuth identity, Vertex
  TTS/refine, Supabase, Sentry incl. PII-by-design request bodies, PostHog
  allowlist). If you change what the app collects/shares, update the Privacy
  Policy + `SUBPROCESSORS`.

**Owner decisions (2026-07-14):** operator named by PRODUCT only ("Atrium",
atriumreader.com — no personal/company name); contact `privacy@atriumreader.com`;
governing law **Brazil** (LGPD framing); deletion is **self-serve**.

**Owner doc-review round (2026-07-14, after first draft):**
- **`SUBPROCESSORS` now has an `identifies` field** ("can this provider identify
  you?") rendered as a 4th Privacy table column. Owner wanted the anonymity
  posture EXPLICIT: only **PostHog** receives data anonymous from the provider's
  POV (random id, no name/email/content); all others handle identifying data.
  Guarded in `legal.test.ts` (PostHog must be the ONLY `^No` row + say
  "anonymous"). When adding a subprocessor, fill `identifies` honestly.
- **PRICING IS COMING: ~US$4.99 (or localized equivalent) for the existing feature
  set.** So the Terms must NOT say "free of charge" (removed) and should stay
  vague on price. When billing lands, add proper payment/refund terms.
- **Both docs' "Changes" sections promise EMAIL advance notice of significant
  changes** — a real commitment; keep an email-notify path in mind before shipping
  a material policy/terms change.

**Self-serve account deletion:** `db.deleteAccount(googleId)` (src/lib/db.ts) →
best-effort purge of `reader-files/<userId>/…`, delete PENDING shares by
`recipient_email` (no `recipient_user_id` FK to cascade on), then hard-delete the
`users` row — **ON DELETE CASCADE** clears items/snippets/drafts/shares/push_subs/
alignment_ready/oauth tokens. Content-addressed `snippet-audio` is shared + NOT
personal data → intentionally NOT purged. Route `DELETE /api/account`
(auth+rateLimit; explicit 500 because `withLogging` RE-THROWS rather than
returning 500). UI: `src/components/DeleteAccountButton.tsx` (useConfirm →
`signOutAction` on success — the JWT still references the deleted account until
signout). Real-DB cascade test: `tests/integration/db/account-delete.test.ts`
(`npm run test:db`). The Playwright test only CANCELS the confirm — never actually
deletes, because that would nuke the shared worker seed user (test-user-wN) and
break later specs in that worker.

**Operator/owner follow-ups before prod (flagged in the PR):** register the two
URLs in Google Cloud Console OAuth consent screen; provision the
`privacy@atriumreader.com` mailbox; lawyer-review the drafted framing; confirm the
effective date. Relates to [[project-google-oauth-branding]],
[[project-posthog-analytics]], [[project-client-instrumentation]],
[[project-direct-pg]], [[project-confirm-on-delete]].
