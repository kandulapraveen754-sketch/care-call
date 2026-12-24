-- CareCall Migration 005: Supabase Storage Bucket & Policies for Incident Photos
-- Run this in Supabase Dashboard -> SQL Editor (requires storage admin privileges).
-- Creates a PRIVATE bucket named 'incident-photos' (max 3 MB, JPEG/PNG/WebP only).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'incident-photos',
  'incident-photos',
  false,
  3145728,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 3145728,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

-- Strict authenticated-only policies on storage.objects (zero anonymous access)
drop policy if exists "incident_photos_storage_insert_auth" on storage.objects;
create policy "incident_photos_storage_insert_auth" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'incident-photos'
    and (storage.foldername(name))[1] = 'incidents'
  );

drop policy if exists "incident_photos_storage_select_authorized" on storage.objects;
create policy "incident_photos_storage_select_authorized" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'incident-photos'
    and (
      public.has_role('coordinator')
      or public.is_verified_helper()
      or exists (
        select 1 from public.incidents i
        where i.id::text = (storage.foldername(name))[2]
          and i.reported_by = auth.uid()
      )
    )
  );

drop policy if exists "incident_photos_storage_delete_coordinator" on storage.objects;
create policy "incident_photos_storage_delete_coordinator" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'incident-photos'
    and public.has_role('coordinator')
  );
