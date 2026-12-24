-- CareCall Migration 004: Rescue Relay Location, Skills & Consent Workflow
-- Purely additive ALTER TABLE statements preserving existing helpers and relay_tasks tables & RLS.

alter table public.helpers
  add column if not exists latitude double precision check (latitude is null or (latitude between -90 and 90)),
  add column if not exists longitude double precision check (longitude is null or (longitude between -180 and 180)),
  add column if not exists location_updated_at timestamptz,
  add column if not exists skills text check (skills is null or char_length(skills) <= 300);

create index if not exists idx_helpers_verified_available_coords
  on public.helpers (latitude, longitude)
  where verified = true and availability = 'available' and latitude is not null and longitude is not null;

alter table public.relay_tasks
  add column if not exists consent_status text not null default 'unassigned'
    check (consent_status in ('unassigned', 'pending_consent', 'accepted', 'rejected', 'withdrawn')),
  add column if not exists offered_helper_id uuid references public.helpers (id) on delete set null,
  add column if not exists instructions text check (instructions is null or char_length(instructions) <= 1000),
  add column if not exists response_note text check (response_note is null or char_length(response_note) <= 500),
  add column if not exists responded_at timestamptz;

create index if not exists idx_relay_tasks_offered_helper
  on public.relay_tasks (offered_helper_id)
  where offered_helper_id is not null;
