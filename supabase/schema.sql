-- Optional Supabase Postgres schema for Registered Mode (cross-device sync).
--
-- Architecture note:
--   Databricks Free Edition is used ONLY for the analytics warehouse (Chess analysis tab).
--   Supabase (Postgres + Auth) is used ONLY for optional OLTP user sync in the Trainer tab.
--   Guest Mode works 100% locally in localStorage without configuring Supabase.
--
-- Setup steps:
--   1. Create a free project at https://supabase.com
--   2. Run this SQL file in Supabase SQL Editor.
--   3. Enable Google provider under Authentication -> Providers.
--   4. Copy your Project URL and public anon key into docs/dashboard/train/config.js
--      (NEVER put the service_role key in client-side code!).

create table if not exists public.trainer_profiles (
    user_id uuid primary key references auth.users(id) on delete cascade,
    chess_username text not null,
    total_solved integer not null default 0,
    total_attempts integer not null default 0,
    current_streak integer not null default 0,
    longest_streak integer not null default 0,
    blunder_free_games integer not null default 0,
    daily_goal integer not null default 5,
    last_seen_end_time bigint not null default 0,
    analyzed_game_urls jsonb not null default '[]'::jsonb,
    solved_puzzle_keys jsonb not null default '[]'::jsonb,
    recent_history jsonb not null default '[]'::jsonb,
    updated_at timestamptz not null default now()
);

-- Idempotent column migrations for existing deployments
alter table public.trainer_profiles
    add column if not exists analyzed_game_urls jsonb not null default '[]'::jsonb;
alter table public.trainer_profiles
    add column if not exists solved_puzzle_keys jsonb not null default '[]'::jsonb;
alter table public.trainer_profiles
    add column if not exists recent_history jsonb not null default '[]'::jsonb;

create table if not exists public.trainer_puzzles (
    user_id uuid not null references auth.users(id) on delete cascade,
    chess_username text not null,
    puzzle_id text not null,
    severity text not null check (severity in ('blunder', 'miss', 'mistake')),
    correct_streak integer not null default 0,
    wrong_count integer not null default 0,
    attempts integer not null default 0,
    retired boolean not null default false,
    payload jsonb not null,
    updated_at timestamptz not null default now(),
    primary key (user_id, puzzle_id)
);

create table if not exists public.trainer_daily_snapshots (
    user_id uuid not null references auth.users(id) on delete cascade,
    chess_username text not null,
    snapshot_date date not null,
    solved_today integer not null default 0,
    cumulative_solved integer not null default 0,
    ratings jsonb not null default '{}'::jsonb,
    primary key (user_id, chess_username, snapshot_date)
);

create table if not exists public.trainer_badges (
    user_id uuid not null references auth.users(id) on delete cascade,
    badge_id text not null,
    earned_at timestamptz not null default now(),
    primary key (user_id, badge_id)
);

-- Enforce strict Row-Level Security so each user sees ONLY their own records
alter table public.trainer_profiles enable row level security;
alter table public.trainer_puzzles enable row level security;
alter table public.trainer_daily_snapshots enable row level security;
alter table public.trainer_badges enable row level security;

drop policy if exists "trainer_profiles_own" on public.trainer_profiles;
create policy "trainer_profiles_own"
    on public.trainer_profiles
    for all
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "trainer_puzzles_own" on public.trainer_puzzles;
create policy "trainer_puzzles_own"
    on public.trainer_puzzles
    for all
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "trainer_daily_snapshots_own" on public.trainer_daily_snapshots;
create policy "trainer_daily_snapshots_own"
    on public.trainer_daily_snapshots
    for all
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

drop policy if exists "trainer_badges_own" on public.trainer_badges;
create policy "trainer_badges_own"
    on public.trainer_badges
    for all
    using (auth.uid() = user_id)
    with check (auth.uid() = user_id);

grant select, insert, update, delete on public.trainer_profiles to authenticated;
grant select, insert, update, delete on public.trainer_puzzles to authenticated;
grant select, insert, update, delete on public.trainer_daily_snapshots to authenticated;
grant select, insert, update, delete on public.trainer_badges to authenticated;

-- Optional insert-only table for anonymous bug reports & feature requests.
-- No SELECT policy is granted so visitors can never read other users' submissions;
-- only the project owner views them in the Supabase Table Editor.
create table if not exists public.trainer_feedback (
    id uuid primary key default gen_random_uuid(),
    kind text not null check (kind in ('bug', 'feature')),
    message text not null,
    contact text,
    page_url text,
    context jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now()
);

alter table public.trainer_feedback enable row level security;

drop policy if exists "trainer_feedback_insert_any" on public.trainer_feedback;
create policy "trainer_feedback_insert_any"
    on public.trainer_feedback
    for insert
    to anon, authenticated
    with check (char_length(trim(message)) >= 5);

grant insert on public.trainer_feedback to anon, authenticated;
