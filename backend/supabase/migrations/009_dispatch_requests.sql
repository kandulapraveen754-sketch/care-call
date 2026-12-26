-- CareCall Migration 009: Dispatch Gateway Audit Tables & RLS
-- Purely additive migration; preserves all existing tables, rows, and policies.
-- Security model:
--   - Explicit anon privilege revocation matching migration 001.
--   - Coordinator-only access reusing public.has_role('coordinator') (SECURITY DEFINER).
--   - dispatch_events is strictly append-only (no UPDATE or DELETE policies).
--   - Unique idempotency_key prevents duplicate outbound dispatch attempts.
--   - Partial unique index prevents duplicate active dispatches per (incident_id, service_type, mode).
--   - Partial unique index on (dispatch_request_id, external_event_id) deduplicates webhook replays.

create table if not exists public.dispatch_requests (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents(id) on delete cascade,
  service_type text not null
    check (service_type in ('medical', 'fire', 'police')),
  mode text not null
    check (mode in ('sandbox', 'production')),
  provider_name text not null,
  idempotency_key text not null unique,
  external_reference_id text,
  status text not null default 'pending'
    check (status in (
      'pending',
      'submitted',
      'acknowledged',
      'accepted',
      'en_route',
      'arrived',
      'completed',
      'rejected',
      'failed',
      'cancelled'
    )),
  provider_confirmed boolean not null default false,
  summary text,
  latitude double precision check (latitude is null or (latitude >= -90 and latitude <= 90)),
  longitude double precision check (longitude is null or (longitude >= -180 and longitude <= 180)),
  requested_by uuid references public.profiles(id) on delete set null,
  last_error text,
  last_provider_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_dispatch_requests_updated_at on public.dispatch_requests;
create trigger trg_dispatch_requests_updated_at
  before update on public.dispatch_requests
  for each row execute function public.set_updated_at();

create index if not exists idx_dispatch_requests_incident
  on public.dispatch_requests (incident_id, created_at desc);

create unique index if not exists idx_dispatch_one_active_per_service
  on public.dispatch_requests (incident_id, service_type, mode)
  where status in ('pending', 'submitted', 'acknowledged', 'accepted', 'en_route', 'arrived');

create table if not exists public.dispatch_events (
  id uuid primary key default gen_random_uuid(),
  dispatch_request_id uuid not null references public.dispatch_requests(id) on delete cascade,
  incident_id uuid not null references public.incidents(id) on delete cascade,
  source text not null
    check (source in ('coordinator_api', 'provider_ack', 'provider_webhook', 'system_error')),
  event_type text not null,
  previous_status text,
  new_status text,
  external_event_id text,
  provider_verified boolean not null default false,
  detail text,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create index if not exists idx_dispatch_events_request
  on public.dispatch_events (dispatch_request_id, created_at asc);

create unique index if not exists idx_dispatch_events_ext_unique
  on public.dispatch_events (dispatch_request_id, external_event_id)
  where external_event_id is not null;

-- Defense in depth: revoke all direct anonymous access (matching migration 001).
revoke all on table
  public.dispatch_requests,
  public.dispatch_events
from anon;

-- Enable Row Level Security
alter table public.dispatch_requests enable row level security;
alter table public.dispatch_events enable row level security;

-- Coordinator-only policies reusing SECURITY DEFINER public.has_role('coordinator').
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'dispatch_requests'
      and policyname = 'dispatch_requests_coordinator_select'
  ) then
    create policy dispatch_requests_coordinator_select
      on public.dispatch_requests
      for select
      to authenticated
      using (public.has_role('coordinator'));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'dispatch_requests'
      and policyname = 'dispatch_requests_coordinator_insert'
  ) then
    create policy dispatch_requests_coordinator_insert
      on public.dispatch_requests
      for insert
      to authenticated
      with check (public.has_role('coordinator'));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'dispatch_requests'
      and policyname = 'dispatch_requests_coordinator_update'
  ) then
    create policy dispatch_requests_coordinator_update
      on public.dispatch_requests
      for update
      to authenticated
      using (public.has_role('coordinator'))
      with check (public.has_role('coordinator'));
  end if;

  -- dispatch_events is strictly append-only (SELECT + INSERT for coordinators; no UPDATE/DELETE).
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'dispatch_events'
      and policyname = 'dispatch_events_coordinator_select'
  ) then
    create policy dispatch_events_coordinator_select
      on public.dispatch_events
      for select
      to authenticated
      using (public.has_role('coordinator'));
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'dispatch_events'
      and policyname = 'dispatch_events_coordinator_insert'
  ) then
    create policy dispatch_events_coordinator_insert
      on public.dispatch_events
      for insert
      to authenticated
      with check (public.has_role('coordinator'));
  end if;
end $$;

-- Add dispatch tables to supabase_realtime publication when available.
do $$
declare
  tbl text;
  target_tables text[] := array['dispatch_requests', 'dispatch_events'];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array target_tables loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end $$;
