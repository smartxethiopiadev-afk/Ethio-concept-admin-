-- Ethio Concept Center — Question Bank Table (Optional Supabase Persistence)
-- Run this once in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- SAFETY:
--   * Grants access ONLY to `service_role` (your server-side secret key).
--   * Safe to re-run (uses IF NOT EXISTS).

create table if not exists public.questions (
  id text primary key,
  grade integer not null check (grade between 9 and 12),
  subject text not null,
  unit integer not null default 1 check (unit >= 1),
  stream text,
  category text not null default 'practice' check (category in ('practice', 'exam', 'quiz')),
  exam_year integer,
  question_text text not null,
  options jsonb not null default '{"A":"","B":"","C":"","D":""}'::jsonb,
  correct_answer text not null check (correct_answer in ('A', 'B', 'C', 'D')),
  explanation text,
  difficulty text not null default 'medium' check (difficulty in ('easy', 'medium', 'hard')),
  source_file text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_questions_grade_subject on public.questions (grade, subject);
create index if not exists idx_questions_category on public.questions (category);
create index if not exists idx_questions_exam_year on public.questions (exam_year);

alter table public.questions enable row level security;

grant usage on schema public to service_role;
grant select, insert, update, delete on table public.questions to service_role;
