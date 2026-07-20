---
name: promo-admin
description: This skill should be used when the user asks to "create a promo", "create a promo code", "disable a code/promo", "create a new ref Z with attribution to user ABC", "list promos", "how many signups used code X", or any other promos / promo-codes / referral-codes administration. Runs SQL against the local stack or (operator-gated) production.
---

# Promo / code / ref administration

The marketing-attribution tables (migration `20260716000000_attribution_promos_inbox.sql`):

- **promos** — the offer: `name`, `demo_duration_days` (nullable → default 24h-post-engagement
  window; N = demo lasts N days past first engagement), `trial_duration_days`
  (default 14; **0 = no trial — card-add charges immediately**), `expires_at`
  (nullable timestamptz), `max_redemptions` (nullable cap; `redeemed_count`
  tracks it atomically), `disabled`.
- **promo_codes** — N codes → 1 promo: `code` (PK, **must be lowercase** — a CHECK
  enforces it), `promo_id`, `disabled`.
- **referral_codes** — `code` (PK, lowercase) → `user_id`; signups arriving with
  `?ref=<code>` get `users.referred_by_id` set to that user.

Codes are matched case-insensitively at signup (`lower($1)`), so store lowercase.
Application happens ONLY at first sign-in (`applySignupAttribution`); disabling a
promo/code stops future redemptions but never touches existing users.

## Choose the database

- **Local stack**: `DATABASE_URL` from `.env.local` / the `/start-supabase` output.
- **Production** (operator-gated): the prod pooler URL lives in Secret Manager as
  `DATABASE_URL` (project `reader-app-496702`). If `claude-vps` lacks access, this
  is an OPERATOR step — ask for the grant rather than working around it:
  ```bash
  export DATABASE_URL="$(gcloud secrets versions access latest --secret=DATABASE_URL --project=reader-app-496702)"
  ```

Run statements with `psql "$DATABASE_URL" -c "<sql>"` (or, local-only,
`supabase db query "<sql>" --local`). **Always echo the row you created/changed
back to the user (use `returning *`).**

## Recipes

**Create a promo (+ its first code):**
```sql
insert into promos (name, demo_duration_days, trial_duration_days, expires_at, max_redemptions)
values ('Launch welcome', 30, 14, '2026-12-31T23:59:59Z', 500)
returning *;
insert into promo_codes (code, promo_id) values ('welcome', '<promo-id>') returning *;
```
Omit `demo_duration_days` (null) to keep the default demo window; use
`trial_duration_days = 0` for "demo, then payment required immediately"; omit
`expires_at`/`max_redemptions` for no bound.

**Add more codes to an existing promo** (N codes → 1 promo — e.g. one code per channel):
```sql
insert into promo_codes (code, promo_id)
values ('welcome-x', '<promo-id>'), ('welcome-newsletter', '<promo-id>') returning *;
```

**Create a ref with attribution to a user** ("create a new ref Z for user ABC"):
```sql
-- resolve the user by email (or google_id/uuid, whatever was given)
insert into referral_codes (code, user_id)
select 'z', id from users where email = 'abc@example.com' returning *;
```

**Disable / re-enable:**
```sql
update promo_codes set disabled = true where code = 'welcome' returning *;   -- one code
update promos set disabled = true where name = 'Launch welcome' returning *; -- whole promo
update referral_codes set disabled = true where code = 'z' returning *;
```

**List / report:**
```sql
-- promos with codes + redemption state
select p.name, p.trial_duration_days, p.demo_duration_days, p.expires_at,
       p.max_redemptions, p.redeemed_count, p.disabled,
       array_agg(pc.code) filter (where pc.code is not null) as codes
  from promos p left join promo_codes pc on pc.promo_id = p.id
 group by p.id order by p.created_at desc;

-- signups by promo / by ref
select p.name, count(u.id) as signups
  from users u join promos p on p.id = u.signup_promo_id group by p.name;
select rc.code, ref.email as referrer, count(u.id) as referred_signups
  from users u
  join referral_codes rc on lower(u.signup_ref_code) = rc.code
  join users ref on ref.id = rc.user_id
 group by rc.code, ref.email;
```

## Notes

- `promo_code_used` on users records the code as TYPED even when the promo was
  dead (disabled/expired/capped) — useful to debug a misfiring campaign; only
  `signup_promo_id` proves it applied.
- The `redeemed_count` increment is the atomic liveness gate — never bump it by
  hand, and don't "free a slot" by decrementing (users keep their applied promo).
- Marketing link shape: `https://atrm.app/<path>?utm_source=…&ref=<ref>&code=<code>`
  — params survive login via the attribution cookie (src/proxy.ts).

Typical chain: create promo → create code(s) → hand the owner the link → later
`disable` + report signups.
