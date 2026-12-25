-- =============================================================================
-- Ethio Concept Admin — Telegram Bot Team, One-Time Invites & Internal Audit Log
-- Run once in Supabase SQL Editor. All statements are idempotent.
-- =============================================================================

-- 1. Authorized Telegram Bot Admins (NEVER exposed to the student mobile app)
create table if not exists public.telegram_admins (
  telegram_user_id text primary key,
  display_name text not null,
  username text,
  role text not null check (role in ('super_admin', 'finance_admin', 'support_admin')),
  is_active boolean not null default true,
  invited_by text,
  created_at timestamptz not null default now()
);

-- 2. One-Time Expiring Telegram Invite Links (stores SHA-256 hash ONLY)
create table if not exists public.telegram_invites (
  id text primary key,
  role text not null check (role in ('super_admin', 'finance_admin', 'support_admin')),
  label text,
  token_hash text unique not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  created_by text not null,
  accepted_by_telegram_id text,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

-- 3. Internal Audit Log (Admin accountability WITHOUT exposing IDs to students)
create table if not exists public.admin_audit_logs (
  id bigserial primary key,
  actor_channel text not null default 'telegram_bot',
  actor_ref text not null,
  action text not null,
  target_type text not null,
  target_id text not null,
  details text,
  created_at timestamptz not null default now()
);

-- 4. Separate internal reviewer column on payment_submissions
--    Student mobile app only reads approved_by / rejection_reason ("Support Team")
alter table public.payment_submissions
  add column if not exists reviewed_by_internal text;

create index if not exists idx_telegram_invites_status on public.telegram_invites (status);
create index if not exists idx_admin_audit_logs_created on public.admin_audit_logs (created_at desc);

-- 5. Telegram Bot Group Forwarding Settings (Pending / Approved / Rejected groups)
create table if not exists public.telegram_bot_settings (
  id text primary key default 'default',
  pending_group_id text,
  approved_group_id text,
  rejected_group_id text,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- Lock all internal tables to server-side service_role key ONLY (blocks student mobile app reads)
alter table public.telegram_admins enable row level security;
alter table public.telegram_invites enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.telegram_bot_settings enable row level security;
