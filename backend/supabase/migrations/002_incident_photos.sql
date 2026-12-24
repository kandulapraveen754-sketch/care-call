-- CareCall Migration 002: Real Incident Photo Storage & RLS
-- Stores validated optional incident photos directly in PostgreSQL (bytea)
-- so uploads persist reliably without requiring an external storage bucket.
-- Max size enforced in both API and database CHECK constraint (3 MB).

create table if not exists public.incident_photos (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null unique references public.incidents (id) on delete cascade,
  filename text not null check (char_length(filename) between 1 and 200),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 3145728),
  data bytea not null,
  uploaded_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_incident_photos_incident on public.incident_photos (incident_id);

revoke all on table public.incident_photos from anon;

alter table public.incident_photos enable row level security;

drop policy if exists "incident_photos_select_authorized" on public.incident_photos;
create policy "incident_photos_select_authorized" on public.incident_photos
  for select to authenticated
  using (
    public.has_role('coordinator')
    or public.is_verified_helper()
    or exists (
      select 1 from public.incidents i
      where i.id = incident_photos.incident_id
        and i.reported_by = auth.uid()
    )
  );

drop policy if exists "incident_photos_insert_reporter" on public.incident_photos;
create policy "incident_photos_insert_reporter" on public.incident_photos
  for insert to authenticated
  with check (
    exists (
      select 1 from public.incidents i
      where i.id = incident_photos.incident_id
        and i.reported_by = auth.uid()
    )
  );

drop policy if exists "incident_photos_coordinator_manage" on public.incident_photos;
create policy "incident_photos_coordinator_manage" on public.incident_photos
  for all to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));
