-- CareCall Migration 003: Structured Evidence Fields for AI Incident Intelligence
-- Extends public.conflict_assessments without dropping or altering existing columns/RLS.

alter table public.conflict_assessments
  add column if not exists analysis_mode text not null default 'deterministic_evidence_v1',
  add column if not exists confidence_score double precision check (confidence_score is null or (confidence_score between 0 and 1)),
  add column if not exists confidence_label text check (confidence_label is null or confidence_label in ('low', 'medium', 'high')),
  add column if not exists intelligence_payload jsonb not null default '{}'::jsonb;
