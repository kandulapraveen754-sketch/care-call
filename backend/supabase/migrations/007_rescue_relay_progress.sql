-- CareCall Migration 007: Rescue Relay Progress Tracking & Duplicate Assignment Guard
-- Purely additive migration preserving all existing tables, enums, rows, and RLS policies.

alter table public.relay_tasks
  add column if not exists progress_status text not null default 'queued'
    check (progress_status in ('queued', 'accepted', 'en_route', 'arrived', 'completed', 'cancelled', 'rejected')),
  add column if not exists progress_updated_at timestamptz;

-- Backfill progress_status honestly from existing persisted status/consent_status
update public.relay_tasks
set progress_status = case
  when status = 'completed' then 'completed'
  when status = 'active' and consent_status = 'accepted' then 'accepted'
  when consent_status = 'rejected' then 'rejected'
  when consent_status = 'withdrawn' then 'cancelled'
  else 'queued'
end
where progress_status = 'queued'
  and (status <> 'queued' or consent_status in ('rejected', 'withdrawn'));

-- Database-level guarantee preventing duplicate active assignments for the same helper.
create unique index if not exists idx_relay_tasks_one_active_helper
  on public.relay_tasks (assigned_helper_id)
  where status = 'active' and assigned_helper_id is not null;
