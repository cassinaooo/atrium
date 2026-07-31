-- Link shares (Copy link): a share row with NO addressed recipient acts as a
-- claimable TEMPLATE — any signed-in opener of its /i/<short> link gets their
-- own copy (a child share row + materialized inbox row), multi-claim by
-- design (owner-approved reversal of the recipient-only-only rule for links
-- the sender deliberately copies).
--
-- Backward-compatible (expand only): existing code never inserts a NULL
-- recipient_email or status 'link', and all new columns are nullable.
-- destructive-ok: the only DROP is drop-and-recreate of the shares.status
-- CHECK to admit the new 'link' value.

-- Template rows are addressed to nobody.
alter table shares alter column recipient_email drop not null;

-- status gains 'link' (the template state; claim rows are normal 'received').
do $$
declare
  con text;
begin
  select conname into con
    from pg_constraint
    where conrelid = 'shares'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%status%'
      and pg_get_constraintdef(oid) not like '%''link''%';
  if con is not null then
    execute format('alter table shares drop constraint %I', con);
    alter table shares
      add constraint shares_status_check
      check (status in ('pending', 'received', 'accepted', 'rejected', 'link'));
  end if;
end $$;

-- Child claim rows point at their template. Template deletion removes the
-- claim-tracking rows only — the materialized inbox content is a real
-- recipient-owned row and survives.
alter table shares add column if not exists link_share_id uuid references shares(id) on delete cascade;

-- One claim row per (template, claimer): re-opening the same link is
-- idempotent, and a concurrent double-open can't double-claim.
create unique index if not exists shares_link_claim
  on shares (link_share_id, recipient_user_id) where link_share_id is not null;

-- The template's source row, so repeat "Copy link" taps reuse one template
-- per (sender, source row, item_type). FK-less on purpose: the payload is a
-- snapshot, so a deleted source doesn't need to cascade anything.
alter table shares add column if not exists source_row_id uuid;

-- Repeat "Copy link" taps on the same item reuse the existing template.
create index if not exists shares_link_template
  on shares (sender_user_id, source_row_id) where status = 'link';
