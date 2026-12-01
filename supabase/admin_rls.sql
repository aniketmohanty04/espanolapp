-- ====================================================================
-- ¡Aventura Española! — Row-Level Security (RLS) & Admin Access Control
-- Run this script in the Supabase SQL Editor (supabase.com)
-- ====================================================================

-- ====================================================================
-- 1. ROW LEVEL SECURITY (RLS) FOR PLAYER PROGRESS TABLE
-- ====================================================================
-- College custom ID/password authentication and progress updates are
-- handled strictly by server endpoints (/api/player, /api/admin/*) using service_role.
-- Direct PostgREST client roles (anon / authenticated) are blocked completely.

alter table if exists public.player_progress enable row level security;

revoke all on public.player_progress from public;
revoke all on public.player_progress from anon;
revoke all on public.player_progress from authenticated;
grant all on public.player_progress to service_role;

drop policy if exists "Allow game anon select" on public.player_progress;
drop policy if exists "Allow game anon insert" on public.player_progress;
drop policy if exists "Allow game anon update" on public.player_progress;
drop policy if exists "Users own progress" on public.player_progress;
drop policy if exists "Users own progress select" on public.player_progress;
drop policy if exists "Users own progress insert" on public.player_progress;
drop policy if exists "Users own progress update" on public.player_progress;
drop policy if exists "Aislamiento de Jugador" on public.player_progress;
drop policy if exists "Player Self Read Policy" on public.player_progress;
drop policy if exists "Player Self Insert Policy" on public.player_progress;
drop policy if exists "Player Self Update Policy" on public.player_progress;
drop policy if exists "Disallow Client Delete Policy" on public.player_progress;

create policy "Player Self Read Policy" on public.player_progress
  for select using (auth.role() = 'service_role');

create policy "Player Self Insert Policy" on public.player_progress
  for insert with check (auth.role() = 'service_role');

create policy "Player Self Update Policy" on public.player_progress
  for update
  using (auth.role() = 'service_role')
  with check (auth.role() = 'service_role');

create policy "Disallow Client Delete Policy" on public.player_progress
  for delete using (auth.role() = 'service_role');

-- ====================================================================
-- 2. ROW LEVEL SECURITY (RLS) FOR GEMINI RATE LIMITING TABLE
-- ====================================================================

alter table if exists public.gemini_rate_limits enable row level security;

revoke all on public.gemini_rate_limits from public;
revoke all on public.gemini_rate_limits from anon;
revoke all on public.gemini_rate_limits from authenticated;
grant select, insert, update, delete on public.gemini_rate_limits to service_role;

drop policy if exists "Deny direct client access" on public.gemini_rate_limits;
create policy "Deny direct client access" on public.gemini_rate_limits
  for all using (auth.role() = 'service_role');

-- ====================================================================
-- 3. CLOUD CURRICULUM & ASSIGNMENTS TABLE (SERVER / ADMIN ONLY)
-- ====================================================================

create table if not exists public.curriculum_content (
  id text primary key default 'active_curriculum',
  curriculum_version int not null default 1,
  data jsonb not null,
  modified_by text not null default 'admin',
  updated_at timestamptz default now()
);

alter table public.curriculum_content enable row level security;

revoke all on public.curriculum_content from public;
revoke all on public.curriculum_content from anon;
revoke all on public.curriculum_content from authenticated;
grant all on public.curriculum_content to service_role;

drop policy if exists "Public Read Curriculum" on public.curriculum_content;
create policy "Public Read Curriculum" on public.curriculum_content
  for select using (auth.role() = 'service_role');

drop policy if exists "Admin Modify Curriculum" on public.curriculum_content;
create policy "Admin Modify Curriculum" on public.curriculum_content
  for all using (auth.role() = 'service_role');

-- ====================================================================
-- 4. NON-SUPERUSER RLS VERIFICATION (TESTS ANON & AUTHENTICATED ROLES)
-- ====================================================================
-- Confirm RLS is enabled on all sensitive tables
select
  schemaname,
  tablename,
  rowsecurity
from pg_tables
where schemaname = 'public'
  and tablename in ('player_progress', 'gemini_rate_limits', 'curriculum_content');

-- Test under anon and authenticated database roles (NOT postgres superuser):
-- Run inside a transaction block; permission denied confirms client isolation:
-- begin;
--   set local role anon;
--   select id, email, password_hash from public.player_progress; -- Expected: ERROR permission denied
-- rollback;
-- begin;
--   set local role authenticated;
--   select id, email, password_hash from public.player_progress; -- Expected: ERROR permission denied
--   update public.player_progress set role = 'admin';             -- Expected: ERROR permission denied
-- rollback;
