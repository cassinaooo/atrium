alter table items
  add column archival_status text not null default 'active'
    check (archival_status in ('active', 'archived', 'deleted'));

create index if not exists items_user_archival_status
  on items (user_id, archival_status);
