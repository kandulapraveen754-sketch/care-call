-- CareCall Initial Database Schema & Row Level Security (RLS)
-- Apply this migration via Supabase Dashboard -> SQL Editor (or psql / Alembic).
-- Contains ZERO mock/seed records and ZERO anonymous access.
-- All UUID defaults use PostgreSQL 13+ built-in gen_random_uuid().

-- ---------------------------------------------------------------------------
-- 1. Domain Enums (idempotent)
-- ---------------------------------------------------------------------------
do $$ begin
  create type public.app_role as enum ('citizen', 'helper', 'coordinator');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.emergency_category as enum ('road_accident', 'fire', 'medical');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.incident_severity as enum ('critical', 'high', 'moderate', 'low');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.incident_status as enum ('received', 'triaging', 'assigned', 'resolved');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.relay_task_status as enum ('queued', 'active', 'completed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.helper_availability_status as enum ('available', 'assigned', 'en_route', 'offline');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- 2. Utility Trigger Functions (explicit search_path for Supabase Advisor)
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Core Tables (7 tables)
-- ---------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text not null default '',
  role public.app_role not null default 'citizen',
  verified boolean not null default false,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Always force lowest-privilege defaults regardless of client-supplied user_metadata.
  insert into public.profiles (id, display_name, role, verified)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'display_name', ''),
    'citizen',
    false
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Role helpers (SECURITY DEFINER avoids recursive RLS evaluation on profiles)
create or replace function public.has_role(target_role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles
      where id = auth.uid()
        and role = target_role
    );
$$;

create or replace function public.is_verified_helper()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from public.profiles
      where id = auth.uid()
        and role = 'helper'
        and verified = true
    );
$$;

-- Trigger guards enforce column-level immutability without recursive RLS subqueries.
create or replace function public.protect_profile_privileged_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.has_role('coordinator') then
    if new.id is distinct from old.id then
      raise exception 'Profile ID cannot be modified.'
        using errcode = '42501';
    end if;
    if new.role is distinct from old.role then
      raise exception 'Only coordinators can modify profile roles.'
        using errcode = '42501';
    end if;
    if new.verified is distinct from old.verified then
      raise exception 'Only coordinators can modify profile verification status.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_profiles_protect_fields on public.profiles;
create trigger trg_profiles_protect_fields
  before update on public.profiles
  for each row execute function public.protect_profile_privileged_fields();

create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  category public.emergency_category not null,
  description text not null check (char_length(description) between 5 and 2000),
  location_text text check (location_text is null or char_length(location_text) <= 300),
  latitude double precision check (latitude is null or (latitude between -90 and 90)),
  longitude double precision check (longitude is null or (longitude between -180 and 180)),
  caller_contact text check (caller_contact is null or char_length(caller_contact) <= 120),
  severity public.incident_severity,
  status public.incident_status not null default 'received',
  reported_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_incidents_updated_at on public.incidents;
create trigger trg_incidents_updated_at
  before update on public.incidents
  for each row execute function public.set_updated_at();

create table if not exists public.witness_reports (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents (id) on delete cascade,
  category public.emergency_category not null,
  statement text not null check (char_length(statement) between 5 and 2000),
  location_text text check (location_text is null or char_length(location_text) <= 300),
  latitude double precision check (latitude is null or (latitude between -90 and 90)),
  longitude double precision check (longitude is null or (longitude between -180 and 180)),
  reported_by uuid references auth.users (id) on delete set null,
  reported_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.incident_timeline_events (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents (id) on delete cascade,
  event_type text not null check (char_length(event_type) between 2 and 80),
  title text not null check (char_length(title) between 2 and 200),
  detail text not null default '',
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now())
);

create table if not exists public.helpers (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 120),
  role_label text not null check (char_length(role_label) between 1 and 80),
  availability public.helper_availability_status not null default 'offline',
  active_task_id uuid,
  verified boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_helpers_updated_at on public.helpers;
create trigger trg_helpers_updated_at
  before update on public.helpers
  for each row execute function public.set_updated_at();

create or replace function public.protect_helper_privileged_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.has_role('coordinator') then
    if new.id is distinct from old.id
      or new.profile_id is distinct from old.profile_id
      or new.verified is distinct from old.verified
      or new.role_label is distinct from old.role_label
      or new.active_task_id is distinct from old.active_task_id then
      raise exception 'Only coordinators can modify helper identity, verification, role, or assignment.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_helpers_protect_fields on public.helpers;
create trigger trg_helpers_protect_fields
  before update on public.helpers
  for each row execute function public.protect_helper_privileged_fields();

create table if not exists public.relay_tasks (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid references public.incidents (id) on delete set null,
  title text not null check (char_length(title) between 3 and 200),
  category public.emergency_category not null,
  status public.relay_task_status not null default 'queued',
  assigned_helper_id uuid references public.helpers (id) on delete set null,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now())
);

drop trigger if exists trg_relay_tasks_updated_at on public.relay_tasks;
create trigger trg_relay_tasks_updated_at
  before update on public.relay_tasks
  for each row execute function public.set_updated_at();

create or replace function public.protect_relay_task_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.has_role('coordinator') then
    if new.id is distinct from old.id
      or new.incident_id is distinct from old.incident_id
      or new.title is distinct from old.title
      or new.category is distinct from old.category
      or new.assigned_helper_id is distinct from old.assigned_helper_id
      or new.created_by is distinct from old.created_by then
      raise exception 'Assigned helpers can only update relay task status.'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_relay_tasks_protect_fields on public.relay_tasks;
create trigger trg_relay_tasks_protect_fields
  before update on public.relay_tasks
  for each row execute function public.protect_relay_task_fields();

-- Add deferred FK from helpers.active_task_id -> relay_tasks.id
do $$ begin
  alter table public.helpers
    add constraint fk_helpers_active_task
    foreign key (active_task_id)
    references public.relay_tasks (id)
    on delete set null;
exception when duplicate_object then null; end $$;

create table if not exists public.conflict_assessments (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.incidents (id) on delete cascade,
  status text not null check (char_length(status) between 2 and 60),
  conflict_count integer not null default 0 check (conflict_count >= 0),
  summary text not null,
  discrepancies jsonb not null default '[]'::jsonb,
  model_version text,
  analyzed_at timestamptz not null default timezone('utc', now())
);

-- ---------------------------------------------------------------------------
-- 4. Indexes
-- ---------------------------------------------------------------------------
create index if not exists idx_incidents_status_created on public.incidents (status, created_at desc);
create index if not exists idx_incidents_category on public.incidents (category);
create index if not exists idx_incidents_reported_by on public.incidents (reported_by);
create index if not exists idx_incidents_coords on public.incidents (latitude, longitude) where latitude is not null and longitude is not null;

create index if not exists idx_witness_reports_incident on public.witness_reports (incident_id, reported_at desc);
create index if not exists idx_timeline_incident on public.incident_timeline_events (incident_id, created_at desc);
create index if not exists idx_helpers_availability on public.helpers (availability) where verified = true;
create index if not exists idx_relay_tasks_status on public.relay_tasks (status, created_at desc);
create index if not exists idx_relay_tasks_incident on public.relay_tasks (incident_id);
create index if not exists idx_conflict_assessments_incident on public.conflict_assessments (incident_id, analyzed_at desc);

-- ---------------------------------------------------------------------------
-- 5. Privilege Hygiene (defense in depth: block anon & direct trigger RPC)
-- ---------------------------------------------------------------------------
revoke all on table
  public.profiles,
  public.incidents,
  public.witness_reports,
  public.incident_timeline_events,
  public.helpers,
  public.relay_tasks,
  public.conflict_assessments
from anon;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.protect_profile_privileged_fields() from public, anon, authenticated;
revoke execute on function public.protect_helper_privileged_fields() from public, anon, authenticated;
revoke execute on function public.protect_relay_task_fields() from public, anon, authenticated;

revoke execute on function public.has_role(public.app_role) from public, anon;
grant execute on function public.has_role(public.app_role) to authenticated;

revoke execute on function public.is_verified_helper() from public, anon;
grant execute on function public.is_verified_helper() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Strict Row Level Security (RLS) — ZERO anonymous access, ZERO recursion
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.incidents enable row level security;
alter table public.witness_reports enable row level security;
alter table public.incident_timeline_events enable row level security;
alter table public.helpers enable row level security;
alter table public.relay_tasks enable row level security;
alter table public.conflict_assessments enable row level security;

-- profiles (non-recursive; privileged fields locked by trg_profiles_protect_fields)
drop policy if exists "profiles_select_own_or_coordinator" on public.profiles;
create policy "profiles_select_own_or_coordinator" on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.has_role('coordinator'));

drop policy if exists "profiles_update_own_safe_fields" on public.profiles;
create policy "profiles_update_own_safe_fields" on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

drop policy if exists "profiles_coordinator_manage" on public.profiles;
create policy "profiles_coordinator_manage" on public.profiles
  for all to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

-- incidents
drop policy if exists "incidents_insert_authenticated" on public.incidents;
create policy "incidents_insert_authenticated" on public.incidents
  for insert to authenticated
  with check (
    reported_by = auth.uid()
    and (
      public.has_role('coordinator')
      or (status = 'received' and severity is null)
    )
  );

drop policy if exists "incidents_select_authorized" on public.incidents;
create policy "incidents_select_authorized" on public.incidents
  for select to authenticated
  using (
    reported_by = auth.uid()
    or public.is_verified_helper()
    or public.has_role('coordinator')
  );

drop policy if exists "incidents_update_coordinator" on public.incidents;
create policy "incidents_update_coordinator" on public.incidents
  for update to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

drop policy if exists "incidents_delete_coordinator" on public.incidents;
create policy "incidents_delete_coordinator" on public.incidents
  for delete to authenticated
  using (public.has_role('coordinator'));

-- witness_reports
drop policy if exists "witness_reports_insert_authenticated" on public.witness_reports;
create policy "witness_reports_insert_authenticated" on public.witness_reports
  for insert to authenticated
  with check (reported_by = auth.uid());

drop policy if exists "witness_reports_select_authorized" on public.witness_reports;
create policy "witness_reports_select_authorized" on public.witness_reports
  for select to authenticated
  using (
    reported_by = auth.uid()
    or public.is_verified_helper()
    or public.has_role('coordinator')
  );

-- incident_timeline_events (immutable audit log: no update/delete policies)
drop policy if exists "timeline_select_authorized" on public.incident_timeline_events;
create policy "timeline_select_authorized" on public.incident_timeline_events
  for select to authenticated
  using (
    public.has_role('coordinator')
    or public.is_verified_helper()
    or exists (
      select 1 from public.incidents i
      where i.id = incident_timeline_events.incident_id
        and i.reported_by = auth.uid()
    )
  );

drop policy if exists "timeline_insert_ops" on public.incident_timeline_events;
create policy "timeline_insert_ops" on public.incident_timeline_events
  for insert to authenticated
  with check (
    (public.has_role('coordinator') or public.is_verified_helper())
    and actor_id = auth.uid()
  );

-- helpers (non-recursive; privileged fields locked by trg_helpers_protect_fields)
drop policy if exists "helpers_select_self_or_coordinator" on public.helpers;
create policy "helpers_select_self_or_coordinator" on public.helpers
  for select to authenticated
  using (
    profile_id = auth.uid()
    or public.has_role('coordinator')
  );

drop policy if exists "helpers_update_self_availability" on public.helpers;
create policy "helpers_update_self_availability" on public.helpers
  for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

drop policy if exists "helpers_coordinator_manage" on public.helpers;
create policy "helpers_coordinator_manage" on public.helpers
  for all to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

-- relay_tasks (status-only updates for helpers enforced by trg_relay_tasks_protect_fields)
drop policy if exists "relay_tasks_select_authorized" on public.relay_tasks;
create policy "relay_tasks_select_authorized" on public.relay_tasks
  for select to authenticated
  using (
    public.has_role('coordinator')
    or (
      public.is_verified_helper()
      and (
        status = 'queued'
        or exists (
          select 1 from public.helpers h
          where h.id = relay_tasks.assigned_helper_id
            and h.profile_id = auth.uid()
        )
      )
    )
  );

drop policy if exists "relay_tasks_coordinator_manage" on public.relay_tasks;
create policy "relay_tasks_coordinator_manage" on public.relay_tasks
  for all to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

drop policy if exists "relay_tasks_helper_update_assigned" on public.relay_tasks;
create policy "relay_tasks_helper_update_assigned" on public.relay_tasks
  for update to authenticated
  using (
    public.is_verified_helper()
    and exists (
      select 1 from public.helpers h
      where h.id = relay_tasks.assigned_helper_id
        and h.profile_id = auth.uid()
    )
  )
  with check (
    public.is_verified_helper()
    and exists (
      select 1 from public.helpers h
      where h.id = relay_tasks.assigned_helper_id
        and h.profile_id = auth.uid()
    )
  );

-- conflict_assessments
drop policy if exists "conflict_assessments_select_ops" on public.conflict_assessments;
create policy "conflict_assessments_select_ops" on public.conflict_assessments
  for select to authenticated
  using (public.has_role('coordinator') or public.is_verified_helper());

drop policy if exists "conflict_assessments_manage_coordinator" on public.conflict_assessments;
create policy "conflict_assessments_manage_coordinator" on public.conflict_assessments
  for all to authenticated
  using (public.has_role('coordinator'))
  with check (public.has_role('coordinator'));

-- ---------------------------------------------------------------------------
-- 7. Optional Realtime Publication (uncomment after verifying in Supabase)
-- ---------------------------------------------------------------------------
-- alter publication supabase_realtime add table public.incidents;
-- alter publication supabase_realtime add table public.incident_timeline_events;
-- alter publication supabase_realtime add table public.relay_tasks;
