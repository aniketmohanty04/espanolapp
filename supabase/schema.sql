-- ====================================================================
-- ¡Aventura Española! — Supabase Remote Cloud Database Schema
-- Run this script in your Supabase Project's SQL Editor (supabase.com)
-- ====================================================================

-- 1. Create the player_progress table
create table if not exists public.player_progress (
  id text primary key,
  email text unique not null,
  display_name text not null default 'Viajero',
  password_hash text not null,
  role text not null default 'user' check (role in ('user', 'admin')),
  progress jsonb not null default '{}'::jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- 2. Create index on email for ultra-fast credential lookups
create index if not exists player_progress_email_idx on public.player_progress (lower(email));

-- 3. Enable Row Level Security (RLS) & strict role privileges
--    All player ID/password authentication, progress sync, and assignments run through
--    verified server endpoints (/api/player, /api/admin/assignments) using SUPABASE_SERVICE_ROLE_KEY.
--    anon & authenticated client PostgREST roles have ZERO direct table privileges and ZERO policy access
--    so password_hash and private student progress can NEVER be read or modified from the browser.
alter table public.player_progress enable row level security;

revoke all on public.player_progress from public;
revoke all on public.player_progress from anon;
revoke all on public.player_progress from authenticated;
grant all on public.player_progress to service_role;

-- 4. Strict Row-Level Security (RLS) policies — NEVER leave tables open with using (true)
drop policy if exists "Allow game anon select" on public.player_progress;
drop policy if exists "Allow game anon insert" on public.player_progress;
drop policy if exists "Allow game anon update" on public.player_progress;

drop policy if exists "Player Self Read Policy" on public.player_progress;
create policy "Player Self Read Policy" on public.player_progress
  for select using (auth.role() = 'service_role');

drop policy if exists "Player Self Insert Policy" on public.player_progress;
create policy "Player Self Insert Policy" on public.player_progress
  for insert with check (auth.role() = 'service_role');

drop policy if exists "Player Self Update Policy" on public.player_progress;
create policy "Player Self Update Policy" on public.player_progress
  for update
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

drop policy if exists "Disallow Client Delete Policy" on public.player_progress;
create policy "Disallow Client Delete Policy" on public.player_progress
  for delete using (auth.role() = 'service_role');

-- 5. Triggers: auto-update 'updated_at' and protect 'role' column from client escalation
create or replace function public.handle_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_player_progress_updated_at on public.player_progress;
create trigger set_player_progress_updated_at
  before update on public.player_progress
  for each row execute procedure public.handle_updated_at();

create or replace function public.protect_player_role()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() = 'service_role' or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.role := 'user';
  elsif tg_op = 'UPDATE' and new.role is distinct from old.role then
    raise exception 'Permission denied: cannot modify role column.';
  end if;
  return new;
end;
$$;

drop trigger if exists enforce_player_role_immutability on public.player_progress;
create trigger enforce_player_role_immutability
  before insert or update on public.player_progress
  for each row execute procedure public.protect_player_role();

-- ====================================================================
-- 6. Gemini API Rate Limiting: 20 calls / minute / user
-- ====================================================================

create table if not exists public.gemini_rate_limits (
  user_id text not null,
  api_name text not null default 'gemini',
  window_start timestamptz not null default now(),
  request_count int not null default 1,
  primary key (user_id, api_name)
);

alter table public.gemini_rate_limits enable row level security;

-- Revoke direct table manipulation from client roles (access is strictly through the secure RPC function)
revoke all on public.gemini_rate_limits from anon, authenticated;
grant select, insert, update, delete on public.gemini_rate_limits to service_role;

drop policy if exists "Allow anon rate limit access" on public.gemini_rate_limits;
drop policy if exists "Deny direct client access" on public.gemini_rate_limits;
create policy "Deny direct client access" on public.gemini_rate_limits
  for all using (false);

-- Atomic Rate Limiting Function (protected with fixed search_path and server-side limit ceiling)
create or replace function public.check_gemini_rate_limit(
  p_user_id text,
  p_max_requests int default 20,
  p_window_seconds int default 60
)
returns table (
  allowed boolean,
  current_count int,
  remaining_calls int,
  reset_in_seconds int
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window_start timestamptz;
  v_count int;
  v_now timestamptz := clock_timestamp();
  v_elapsed_seconds int;
  v_clean_user_id text;
  c_max_allowed constant int := 20;
  c_window_min constant int := 60;
  c_window_max constant int := 3600;
begin
  -- Validate user identifier (non-empty, bounded length)
  v_clean_user_id := left(trim(coalesce(p_user_id, '')), 200);
  if v_clean_user_id = '' then
    raise exception 'p_user_id must be a non-empty identifier';
  end if;

  -- Enforce server-side security ceilings on parameters
  p_max_requests := least(greatest(coalesce(p_max_requests, c_max_allowed), 1), c_max_allowed);
  p_window_seconds := least(greatest(coalesce(p_window_seconds, c_window_min), c_window_min), c_window_max);

  -- Atomic upsert: increments up to p_max_requests + 1 so request #21 returns allowed = false
  -- while capping further increments to avoid integer overflow until the window resets.
  insert into public.gemini_rate_limits (user_id, api_name, window_start, request_count)
  values (v_clean_user_id, 'gemini', v_now, 1)
  on conflict (user_id, api_name) do update
  set request_count = case
        when floor(extract(epoch from (v_now - public.gemini_rate_limits.window_start)))::int >= p_window_seconds
        then 1
        when public.gemini_rate_limits.request_count <= p_max_requests
        then public.gemini_rate_limits.request_count + 1
        else public.gemini_rate_limits.request_count
      end,
      window_start = case
        when floor(extract(epoch from (v_now - public.gemini_rate_limits.window_start)))::int >= p_window_seconds
        then v_now
        else public.gemini_rate_limits.window_start
      end
  returning window_start, request_count into v_window_start, v_count;

  v_elapsed_seconds := floor(extract(epoch from (v_now - v_window_start)))::int;

  -- If within limit (requests 1..p_max_requests), allow request
  if v_count <= p_max_requests then
    return query select
      true,
      v_count,
      p_max_requests - v_count,
      greatest(1, p_window_seconds - v_elapsed_seconds);
    return;
  end if;

  -- Limit exceeded (request p_max_requests + 1 and beyond): reject until window resets
  return query select
    false,
    p_max_requests,
    0,
    greatest(1, p_window_seconds - v_elapsed_seconds);
end;
$$;

-- Restrict execution strictly to backend service_role (never callable directly by anon/authenticated)
revoke all on function public.check_gemini_rate_limit(text, int, int) from public;
revoke all on function public.check_gemini_rate_limit(text, int, int) from anon;
revoke all on function public.check_gemini_rate_limit(text, int, int) from authenticated;
grant execute on function public.check_gemini_rate_limit(text, int, int) to service_role;

-- Generalized atomic rate limiting RPC for auth, admin login, superadmin, TTS, and pronunciation
create or replace function public.check_action_rate_limit(
  p_bucket_key text,
  p_api_name text default 'auth',
  p_max_requests int default 5,
  p_window_seconds int default 900
)
returns table (
  allowed boolean,
  current_count int,
  remaining_calls int,
  reset_in_seconds int
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_window_start timestamptz;
  v_count int;
  v_now timestamptz := clock_timestamp();
  v_elapsed_seconds int;
  v_clean_key text;
  v_clean_api text;
  c_max_allowed constant int := 120;
  c_window_min constant int := 30;
  c_window_max constant int := 86400;
begin
  v_clean_key := left(trim(coalesce(p_bucket_key, '')), 200);
  v_clean_api := left(regexp_replace(trim(coalesce(p_api_name, 'auth')), '[^a-zA-Z0-9_:-]', '', 'g'), 64);
  if v_clean_key = '' or v_clean_api = '' then
    raise exception 'p_bucket_key and p_api_name must be non-empty';
  end if;

  p_max_requests := least(greatest(coalesce(p_max_requests, 5), 1), c_max_allowed);
  p_window_seconds := least(greatest(coalesce(p_window_seconds, 900), c_window_min), c_window_max);

  insert into public.gemini_rate_limits (user_id, api_name, window_start, request_count)
  values (v_clean_key, v_clean_api, v_now, 1)
  on conflict (user_id, api_name) do update
  set request_count = case
        when floor(extract(epoch from (v_now - public.gemini_rate_limits.window_start)))::int >= p_window_seconds
        then 1
        when public.gemini_rate_limits.request_count <= p_max_requests
        then public.gemini_rate_limits.request_count + 1
        else public.gemini_rate_limits.request_count
      end,
      window_start = case
        when floor(extract(epoch from (v_now - public.gemini_rate_limits.window_start)))::int >= p_window_seconds
        then v_now
        else public.gemini_rate_limits.window_start
      end
  returning window_start, request_count into v_window_start, v_count;

  v_elapsed_seconds := floor(extract(epoch from (v_now - v_window_start)))::int;

  if v_count <= p_max_requests then
    return query select
      true,
      v_count,
      p_max_requests - v_count,
      greatest(1, p_window_seconds - v_elapsed_seconds);
    return;
  end if;

  return query select
    false,
    p_max_requests,
    0,
    greatest(1, p_window_seconds - v_elapsed_seconds);
end;
$$;

revoke all on function public.check_action_rate_limit(text, text, int, int) from public;
revoke all on function public.check_action_rate_limit(text, text, int, int) from anon;
revoke all on function public.check_action_rate_limit(text, text, int, int) from authenticated;
grant execute on function public.check_action_rate_limit(text, text, int, int) to service_role;

-- Success check
select '¡Aventura Española cloud schema successfully applied!' as status;
