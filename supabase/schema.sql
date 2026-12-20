-- FitBeast schema for Supabase (free tier).
-- Run once in Supabase Dashboard → SQL Editor → New query → paste → Run.
-- Re-runnable: every statement is idempotent.

create extension if not exists pgcrypto;

-- 1. Profiles (one row per auth user)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  sex text check (sex in ('male', 'female', 'other')),
  birth_date date,
  height_cm numeric,
  updated_at timestamptz not null default now()
);

-- 2. One row per import (audit trail / history)
create table if not exists public.health_imports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  source_file text,
  file_bytes bigint,
  record_count integer,
  day_count integer,
  first_day date,
  last_day date,
  app_version text,
  imported_at timestamptz not null default now()
);
create index if not exists health_imports_user_idx on public.health_imports (user_id, imported_at desc);

-- 3. Daily rollups: the whole export is aggregated in the browser to one JSONB row per day.
create table if not exists public.daily_metrics (
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  metrics jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);

-- 4. Report snapshots (score history)
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  generated_at timestamptz not null default now(),
  score integer,
  payload jsonb not null
);
create index if not exists reports_user_idx on public.reports (user_id, generated_at desc);

-- Row level security: every table denies everyone except the owning, signed-in user.
alter table public.profiles enable row level security;
alter table public.health_imports enable row level security;
alter table public.daily_metrics enable row level security;
alter table public.reports enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
drop policy if exists "profiles_insert_own" on public.profiles;
drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_select_own" on public.profiles for select using (auth.uid() = id);
create policy "profiles_insert_own" on public.profiles for insert with check (auth.uid() = id);
create policy "profiles_update_own" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "health_imports_own" on public.health_imports;
create policy "health_imports_own" on public.health_imports for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "daily_metrics_own" on public.daily_metrics;
create policy "daily_metrics_own" on public.daily_metrics for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "reports_own" on public.reports;
create policy "reports_own" on public.reports for all
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant usage on schema public to authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, insert, update, delete on public.health_imports to authenticated;
grant select, insert, update, delete on public.daily_metrics to authenticated;
grant select, insert, update, delete on public.reports to authenticated;
revoke all on public.profiles from anon;
revoke all on public.health_imports from anon;
revoke all on public.daily_metrics from anon;
revoke all on public.reports from anon;

-- Auto-create a profile row whenever a user signs up.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users can delete their own account (auth user + cascaded health rows). Needed because the
-- anon client cannot touch auth.users directly.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  delete from auth.users where id = uid;
end;
$$;
revoke all on function public.delete_my_account() from public;
grant execute on function public.delete_my_account() to authenticated;

-- PostgREST needs to see the new tables immediately (avoids a brief 404 after running this).
notify pgrst, 'reload schema';

-- Quick sanity check:
select 'fitbeast schema ready' as status,
       (select count(*) from pg_policies where schemaname = 'public' and tablename in ('profiles','health_imports','daily_metrics','reports')) as rls_policies;
