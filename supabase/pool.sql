-- ============================================================
--  Pool (8-ball): run once in Supabase → SQL Editor (after schema.sql).
--  Safe to run again.
--
--  Each shot is saved with what the table looked like before it, so the
--  other person can watch it played back. Only whoever's turn it is can
--  take the next shot.
-- ============================================================

create table if not exists public.pool_games (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references public.couples(id) on delete cascade,
  players    uuid[] not null check (array_length(players, 1) = 2),   -- [breaker, other]
  state      jsonb not null,
  turn       uuid,
  shot_no    int not null default 0,
  winner     uuid,
  resigned   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists pool_games_couple on public.pool_games (couple_id, updated_at desc);

create table if not exists public.pool_shots (
  game_id    uuid not null references public.pool_games(id) on delete cascade,
  n          int  not null,
  shooter    uuid not null references auth.users(id) on delete cascade,
  shot       jsonb not null,
  summary    text,
  created_at timestamptz not null default now(),
  primary key (game_id, n)
);

create or replace function public.pool_new(st jsonb)
returns public.pool_games language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.my_couple_id();
  them uuid;
  g public.pool_games;
begin
  if c is null then raise exception 'Pair up first'; end if;
  select id into them from profiles where couple_id = c and id <> auth.uid() limit 1;
  if them is null then raise exception 'Your person needs to join first'; end if;
  if jsonb_typeof(st) <> 'object' or octet_length(st::text) > 20000 then raise exception 'Bad table'; end if;
  insert into pool_games (couple_id, players, state, turn) values (c, array[auth.uid(), them], st, auth.uid())
  returning * into g;
  return g;
end $$;

create or replace function public.pool_shoot(g uuid, n int, shot jsonb, st jsonb, next_turn uuid, win uuid, summary text)
returns public.pool_games language plpgsql security definer set search_path = public as $$
declare r public.pool_games;
begin
  select * into r from pool_games where id = g and couple_id = public.my_couple_id() for update;
  if not found then raise exception 'That game isn''t here any more'; end if;
  if r.winner is not null then raise exception 'This game is already over'; end if;
  if r.turn is distinct from auth.uid() then raise exception 'It''s not your shot'; end if;
  if n <> r.shot_no + 1 then raise exception 'This game moved on. Reopen it to catch up'; end if;
  if win is not null and not (win = any(r.players)) then raise exception 'Bad winner'; end if;
  if win is null and (next_turn is null or not (next_turn = any(r.players))) then raise exception 'Bad turn'; end if;
  if jsonb_typeof(st) <> 'object' or octet_length(st::text) > 20000 or octet_length(shot::text) > 20000 then raise exception 'Bad shot'; end if;
  insert into pool_shots (game_id, n, shooter, shot, summary) values (g, n, auth.uid(), shot, left(summary, 140));
  update pool_games
     set state = st, shot_no = n, winner = win, turn = case when win is null then next_turn end, updated_at = now()
   where id = g returning * into r;
  return r;
end $$;

create or replace function public.pool_resign(g uuid)
returns public.pool_games language plpgsql security definer set search_path = public as $$
declare r public.pool_games;
begin
  update pool_games
     set winner = (select p from unnest(players) p where p <> auth.uid() limit 1), turn = null, resigned = true, updated_at = now()
   where id = g and couple_id = public.my_couple_id() and auth.uid() = any(players) and winner is null
  returning * into r;
  if not found then raise exception 'That game can''t be conceded now'; end if;
  return r;
end $$;

alter table public.pool_games enable row level security;
alter table public.pool_shots enable row level security;

drop policy if exists "see our pool games" on public.pool_games;
create policy "see our pool games" on public.pool_games for select to authenticated
  using (couple_id = public.my_couple_id());

drop policy if exists "see our pool shots" on public.pool_shots;
create policy "see our pool shots" on public.pool_shots for select to authenticated
  using (exists (select 1 from public.pool_games g where g.id = game_id and g.couple_id = public.my_couple_id()));

-- No direct writes: games change only through the functions above.
grant select on public.pool_games, public.pool_shots to authenticated;
grant all on public.pool_games, public.pool_shots to service_role;
grant execute on function public.pool_new(jsonb), public.pool_shoot(uuid, int, jsonb, jsonb, uuid, uuid, text), public.pool_resign(uuid)
  to authenticated;
