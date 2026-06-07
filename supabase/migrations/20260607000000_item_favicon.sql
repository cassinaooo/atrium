-- Add a favicon_url to items: the source site's logo, now shown as the card
-- thumbnail. cover_url (the page thumbnail image) is intentionally retained for
-- a future offline-reading header — this only adds the new column.
alter table items add column if not exists favicon_url text;
