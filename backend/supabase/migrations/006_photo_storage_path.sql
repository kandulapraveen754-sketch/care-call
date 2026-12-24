-- CareCall Migration 006: Persist Photo Storage Path & Backend on Incidents and Photos
-- Purely additive ALTER TABLE statements preserving all existing data and RLS.

alter table public.incidents
  add column if not exists photo_storage_path text check (photo_storage_path is null or char_length(photo_storage_path) <= 400);

alter table public.incident_photos
  add column if not exists storage_backend text not null default 'postgresql_fallback'
    check (storage_backend in ('supabase_storage', 'postgresql_fallback')),
  add column if not exists storage_path text check (storage_path is null or char_length(storage_path) <= 400);
