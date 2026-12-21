-- ============================================================
--  Daily Word — run once in Supabase → SQL Editor (after schema.sql).
--  Safe to run again.
-- ============================================================

create table if not exists public.word_games (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  game_date  date not null,
  guesses    text[] not null default '{}',
  solved     boolean not null default false,
  finished   boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint word_games_pkey primary key (couple_id, user_id, game_date),
  check (cardinality(guesses) <= 6)
);
create index if not exists word_games_couple_date on public.word_games (couple_id, game_date desc);

-- A finished game is locked: no changing your answer after you see theirs.
create or replace function public.word_game_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.finished then
    raise exception 'That game is already finished';
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists word_game_guard on public.word_games;
create trigger word_game_guard before insert or update on public.word_games
  for each row execute function public.word_game_guard();

alter table public.word_games enable row level security;

-- You only read and write your own rows directly…
drop policy if exists "my word games" on public.word_games;
create policy "my word games" on public.word_games for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and couple_id = public.my_couple_id());

-- …and see your partner's through this, which hides their guesses for a day
-- until you've finished that day yourself (no accidental spoilers).
create or replace function public.word_partner_games(since date)
returns table (game_date date, n_guesses int, solved boolean, finished boolean, guesses text[])
language sql stable security definer set search_path = public as $$
  select w.game_date, cardinality(w.guesses), w.solved, w.finished,
         case when w.game_date < (now() at time zone c.tz)::date
                or exists (select 1 from word_games m
                            where m.user_id = auth.uid() and m.couple_id = w.couple_id
                              and m.game_date = w.game_date and m.finished)
              then w.guesses end
    from word_games w join couples c on c.id = w.couple_id
   where w.couple_id = public.my_couple_id()
     and w.user_id <> auth.uid()
     and w.game_date >= since
   order by w.game_date desc
$$;

grant select, insert, update on public.word_games to authenticated;
grant all on public.word_games to service_role;
grant execute on function public.word_partner_games(date) to authenticated;
