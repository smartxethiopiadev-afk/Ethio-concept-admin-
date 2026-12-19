-- Ethio Concept Center — Admin Team, RBAC Roles & Email Invites Schema
-- Run this SQL once in Supabase Dashboard -> SQL Editor for persistent team management.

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

-- Index for fast lookup by invite email and status
create index if not exists idx_admin_invites_email on public.admin_invites (lower(email));
create index if not exists idx_admin_invites_status on public.admin_invites (status);

-- Keep tables locked to server-side service_role key only
alter table public.admin_users enable row level security;
alter table public.admin_invites enable row level security;
