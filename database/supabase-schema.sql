-- Supabase (PostgreSQL) schema for Kolkata Fatafat Virtual Points Game
-- Run in Supabase SQL Editor. Enables RLS.

create extension if not exists "pgcrypto";

-- admins
create table if not exists public.admins (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  salt text not null,
  display_name text,
  created_at timestamptz not null default now()
);

-- users
create table if not exists public.users (
  id text primary key,               -- unique User ID
  password_hash text not null,
  salt text not null,
  display_name text not null,
  status text not null default 'active' check (status in ('active','blocked')),
  created_at timestamptz not null default now(),
  created_by uuid references public.admins(id)
);

-- wallets
create table if not exists public.wallets (
  user_id text primary key references public.users(id) on delete cascade,
  balance bigint not null default 0,
  updated_at timestamptz not null default now()
);

-- points_transactions
create table if not exists public.points_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null references public.users(id) on delete cascade,
  type text not null,
  amount bigint not null,
  prev_balance bigint not null,
  new_balance bigint not null,
  admin_note text,
  admin_id uuid references public.admins(id),
  created_at timestamptz not null default now()
);

-- game_rounds
create table if not exists public.game_rounds (
  id uuid primary key default gen_random_uuid(),
  round_code text not null,
  round_name text not null,
  round_date date not null,
  draw_time text not null,
  status text not null default 'open' check (status in ('open','drawn','closed','cancelled')),
  status_manual boolean not null default false,
  result_single text,
  result_patti text,
  published_at timestamptz,
  published_by uuid references public.admins(id),
  created_at timestamptz not null default now(),
  unique (round_code, round_date)
);

create table if not exists public.tips (
  id uuid primary key default gen_random_uuid(),
  text text not null,
  status text not null default 'draft' check (status in ('draft','published')),
  created_at timestamptz not null default now(),
  published_at timestamptz
);

-- game_plays
create table if not exists public.game_plays (
  id uuid primary key default gen_random_uuid(),
  play_uid text not null unique,
  user_id text not null references public.users(id) on delete cascade,
  round_id uuid not null references public.game_rounds(id) on delete cascade,
  play_type text not null check (play_type in ('single','patti')),
  pick text not null,
  points bigint not null,
  status text not null default 'pending' check (status in ('pending','won','lost','cancelled')),
  payout bigint not null default 0,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);

-- game_results
create table if not exists public.game_results (
  id uuid primary key default gen_random_uuid(),
  round_id uuid not null unique references public.game_rounds(id) on delete cascade,
  result_single text not null,
  result_patti text not null,
  published_at timestamptz not null default now(),
  published_by uuid references public.admins(id)
);

-- sessions
create table if not exists public.sessions (
  token text primary key,
  subject_type text not null check (subject_type in ('admin','user')),
  subject_id text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_plays_user on public.game_plays(user_id);
create index if not exists idx_plays_round on public.game_plays(round_id);
create index if not exists idx_tx_user on public.points_transactions(user_id);
create index if not exists idx_rounds_date on public.game_rounds(round_date);

-- Enable RLS
alter table public.users enable row level security;
alter table public.wallets enable row level security;
alter table public.points_transactions enable row level security;
alter table public.game_plays enable row level security;
alter table public.game_rounds enable row level security;
alter table public.game_results enable row level security;

-- RLS policies are intentionally minimal: with RLS enabled and no permissive
-- policies, direct (anon/authenticated) access is denied by default.
-- All reads/writes happen through the backend using the service role key,
-- which bypasses RLS. This keeps point changes and private data server-controlled.

-- Grant privileges to service_role (needed when tables are created via SQL Editor)
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all functions in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- Note: all writes are performed by the backend using the service role key,
-- which bypasses RLS. The policies above protect direct client access.

-- ---------------------------------------------------------------------------
-- Migrations for databases created from an older version of this file:
--
--   alter table public.game_rounds drop constraint if exists game_rounds_status_check;
--   alter table public.game_rounds add constraint game_rounds_status_check
--     check (status in ('open','drawn','closed','cancelled'));
--   alter table public.game_rounds
--     add column if not exists status_manual boolean not null default false;
-- ---------------------------------------------------------------------------