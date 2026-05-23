-- Remove offline download feature: file uploads (PDF/EPUB) and associated storage.
--
-- Migration impact: all existing pdf/epub items are deleted because their
-- backing files in Supabase Storage will no longer be accessible once the
-- bucket is removed. Link items are untouched.
--
-- MANUAL STEP (production): after running this migration, delete the
-- reader-files Storage bucket via the Supabase dashboard or:
--   curl -X DELETE https://<project>.supabase.co/storage/v1/bucket/reader-files \
--     -H "Authorization: Bearer <service_role_key>"
-- The bucket must be emptied first if it contains files.

-- 1. Delete orphaned file items before altering constraints
delete from items where type in ('pdf', 'epub');

-- 2. Drop the file_path column (no longer needed)
alter table items drop column if exists file_path;

-- 3. Tighten the type check to only allow 'link'
alter table items drop constraint if exists items_type_check;
alter table items add constraint items_type_check check (type = 'link');

-- 4. Drop storage RLS policies for the reader-files bucket
drop policy if exists "storage_upload_own" on storage.objects;
drop policy if exists "storage_read_own" on storage.objects;
drop policy if exists "storage_delete_own" on storage.objects;
