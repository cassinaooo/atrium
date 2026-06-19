-- Merged "Collection" home: links (items) and snippets are shown in ONE list.
-- They have independent per-type `position` scales (kept for the Archive's
-- per-type lists), so the unified list needs ONE comparable ordering key.
--
-- Add a nullable `collection_position` to both tables:
--   * Backfilled from -epoch(created_at) so the existing rows interleave by
--     recency (newest = smallest = top), matching the per-type "new/restored
--     row goes to the top" convention.
--   * DEFAULT -epoch(now()): a freshly inserted row (new link, new passage, an
--     accepted share materialised into the recipient's library) automatically
--     lands at the top of the merged list with NO insert-path code change.
--   * Drag-reorder rewrites this value via the fractional `between(prev, next)`
--     helper through POST /api/collection/reorder (cross-type aware).
--
-- Additive + backward-compatible (expand/contract): old clients ignore the
-- column; the column is nullable so no write path is forced to set it.
alter table items    add column if not exists collection_position double precision;
alter table snippets add column if not exists collection_position double precision;

update items    set collection_position = -extract(epoch from created_at) where collection_position is null;
update snippets set collection_position = -extract(epoch from created_at) where collection_position is null;

alter table items    alter column collection_position set default -extract(epoch from now());
alter table snippets alter column collection_position set default -extract(epoch from now());
