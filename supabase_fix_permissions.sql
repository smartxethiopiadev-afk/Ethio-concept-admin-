-- Ethio Concept Center — One-Time Permissions & Team Schema Fix
-- Run this once in: Supabase Dashboard -> SQL Editor -> New Query -> Run
--
-- SAFETY:
--   * Grants access ONLY to `service_role` (your server-side secret key).
--   * Does NOT grant access to `anon` or `public` users.
--   * Safe to re-run (uses IF EXISTS / IF NOT EXISTS).

-- 1. Create Admin Team & Email Invite tables (fixes the yellow banner on Team tab)
create table if not exists public.admin_users (
  id text primary key,
  email text unique not null,
  full_name text not null,
  password_salt text not null,
  password_hash text not null,
  role text not null check (role in ('super_admin', 'code_admin', 'finance_admin', 'support_admin')),
  assigned_modules jsonb not null default '[]'::jsonb,
  work_scope text,
  is_active boolean not null default true,
  invited_by text,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.admin_invites (
  id text primary key,
  email text not null,
  full_name text not null,
  role text not null check (role in ('super_admin', 'code_admin', 'finance_admin', 'support_admin')),
  assigned_modules jsonb not null default '[]'::jsonb,
  work_scope text,
  token_hash text unique not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  invited_by text not null,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_invites_email on public.admin_invites (lower(email));
create index if not exists idx_admin_invites_status on public.admin_invites (status);

alter table public.admin_users enable row level security;
alter table public.admin_invites enable row level security;

-- 2. Safely grant privileges to `service_role` ONLY on existing tables
--    (Fixes: "permission denied for table learning_contents / student_progress [42501]")
grant usage on schema public to service_role;

do $$
declare
  tbl text;
  tbls text[] := array[
    'students',
    'payment_submissions',
    'learning_contents',
    'student_progress',
    'feedback_reports',
    'admin_users',
    'admin_invites'
  ];
begin
  foreach tbl in array tbls loop
    if exists (
      select 1 from information_schema.tables
      where table_schema = 'public' and table_name = tbl
    ) then
      execute format('grant select, insert, update, delete on table public.%I to service_role', tbl);
    end if;
  end loop;
end $$;

grant usage, select on all sequences in schema public to service_role;

-- 3. Optional: add package_expires_at & pending_packages columns if your students table doesn't have them
--    (Uncomment the two lines below ONLY if you want to grant subscriptions directly on public.students)
-- alter table public.students add column if not exists package_expires_at timestamptz;
-- alter table public.students add column if not exists pending_packages jsonb not null default '[]'::jsonb;
