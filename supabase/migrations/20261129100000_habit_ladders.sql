-- Ladders (Settings → Experimental, 29 Nov): habits with levels. Additive only: two new tables, one new column.
--   habits      : a habit and its ladder of levels [{ "id", "name", "detail" }], lowest first (1–10 levels),
--                 the weekdays it's for (0 = Monday … 6 = Sunday) and whether it's a habit to build or to break.
--   habit_logs  : one row per habit per day: the level reached (0 = didn't do it) and an optional note.
--   journal_entries.habit_ids : journal entries can be linked to habits, like task_ids for tasks.

create table if not exists public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null default '',
  emoji text not null default '🪜',
  kind text not null default 'build',
  levels jsonb not null default '[]',
  days int[] not null default '{0,1,2,3,4,5,6}',
  archived boolean not null default false,
  sort double precision not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists habits_user_idx on public.habits(user_id);

create table if not exists public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  habit_id uuid not null references public.habits(id) on delete cascade,
  day date not null,
  level int not null default 0,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (habit_id, day)
);
create index if not exists habit_logs_user_idx on public.habit_logs(user_id, day);

drop trigger if exists habits_updated on public.habits;
create trigger habits_updated before update on public.habits for each row execute function public.set_updated_at();
drop trigger if exists habit_logs_updated on public.habit_logs;
create trigger habit_logs_updated before update on public.habit_logs for each row execute function public.set_updated_at();

alter table public.habits enable row level security;
alter table public.habit_logs enable row level security;
do $$
declare t text;
begin
  foreach t in array array['habits', 'habit_logs'] loop
    execute format('drop policy if exists "own rows select" on public.%I', t);
    execute format('drop policy if exists "own rows insert" on public.%I', t);
    execute format('drop policy if exists "own rows update" on public.%I', t);
    execute format('drop policy if exists "own rows delete" on public.%I', t);
    execute format('create policy "own rows select" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "own rows insert" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "own rows update" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "own rows delete" on public.%I for delete to authenticated using ((select auth.uid()) = user_id)', t);
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

alter table public.journal_entries add column if not exists habit_ids uuid[] not null default '{}';
