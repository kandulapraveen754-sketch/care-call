-- CareCall Migration 008: Add Core Tables to supabase_realtime Publication
-- Purely additive; existing RLS policies remain strictly enforced (zero anon leakage).

do $$
declare
  tbl text;
  target_tables text[] := array[
    'incidents',
    'witness_reports',
    'conflict_assessments',
    'helpers',
    'relay_tasks'
  ];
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
