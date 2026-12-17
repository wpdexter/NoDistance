-- ============================================================
--  Quiz Battle — run once in Supabase → SQL Editor (after schema.sql).
--  Safe to run again.
-- ============================================================

create table if not exists public.quiz_rounds (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references public.couples(id) on delete cascade,
  created_by uuid not null references auth.users(id) on delete cascade,
  kind       text not null check (kind in ('trivia', 'about')),
  subject    uuid references auth.users(id) on delete cascade,  -- 'about' rounds: whose answers are the truth
  title      text not null check (char_length(title) <= 60),
  questions  jsonb not null check (jsonb_typeof(questions) = 'array' and jsonb_array_length(questions) between 1 and 20),
  created_at timestamptz not null default now(),
  check ((kind = 'trivia' and subject is null) or (kind = 'about' and subject is not null and subject = created_by))
);
create index if not exists quiz_rounds_couple on public.quiz_rounds (couple_id, created_at desc);

create table if not exists public.quiz_answers (
  round_id   uuid not null references public.quiz_rounds(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  q_index    int  not null,
  choice     int  not null check (choice between -1 and 3),  -- -1 = ran out of time
  ms         int  not null default 15000,
  correct    boolean,
  points     int  not null default 0,
  created_at timestamptz not null default now(),
  primary key (round_id, user_id, q_index)
);

-- The server marks every answer and works out the points, so scores can't be fudged.
create or replace function public.quiz_score_answer()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r     public.quiz_rounds;
  truth int;
  lim   constant int := 15000;
begin
  select * into r from quiz_rounds where id = new.round_id;
  if not found or r.couple_id is distinct from (select couple_id from profiles where id = new.user_id) then
    raise exception 'No such quiz';
  end if;
  if new.q_index < 0 or new.q_index >= jsonb_array_length(r.questions) then
    raise exception 'No such question';
  end if;
  new.ms := least(greatest(coalesce(new.ms, lim), 0), lim);
  new.created_at := now();

  if r.kind = 'about' then
    if new.user_id = r.subject then      -- answering about yourself: that's the truth, no score
      if new.choice < 0 then raise exception 'Pick an answer'; end if;
      new.correct := null; new.points := 0;
      return new;
    end if;
    select choice into truth from quiz_answers where round_id = r.id and user_id = r.subject and q_index = new.q_index;
    if truth is null then raise exception 'They haven''t answered that one yet'; end if;
  else
    truth := (r.questions -> new.q_index ->> 'answer')::int;
  end if;

  new.correct := new.choice = truth;
  new.points  := case when new.correct then 500 + round(500 * (1 - new.ms::numeric / lim))::int else 0 end;
  return new;
end $$;

drop trigger if exists quiz_score_answer on public.quiz_answers;
create trigger quiz_score_answer before insert on public.quiz_answers
  for each row execute function public.quiz_score_answer();

-- Have I answered this question? (Used so you only see their answer after giving yours.)
create or replace function public.quiz_i_answered(r uuid, q int)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from quiz_answers where round_id = r and q_index = q and user_id = auth.uid())
$$;

-- Progress for the quiz list: how far each of you got; their points only once you've finished too.
create or replace function public.quiz_progress(since timestamptz)
returns table (round_id uuid, user_id uuid, answered int, points int)
language sql stable security definer set search_path = public as $$
  with mine as (
    select a.round_id, count(*) as n
      from quiz_answers a join quiz_rounds r on r.id = a.round_id
     where a.user_id = auth.uid() and r.couple_id = public.my_couple_id() and r.created_at >= since
     group by a.round_id
  )
  select a.round_id, a.user_id, count(*)::int,
         case when a.user_id = auth.uid()
                or coalesce((select n from mine where mine.round_id = a.round_id), 0) >= jsonb_array_length(r.questions)
              then sum(a.points)::int end
    from quiz_answers a join quiz_rounds r on r.id = a.round_id
   where r.couple_id = public.my_couple_id() and r.created_at >= since
   group by a.round_id, a.user_id, r.questions
$$;

alter table public.quiz_rounds  enable row level security;
alter table public.quiz_answers enable row level security;

drop policy if exists "see our quizzes" on public.quiz_rounds;
create policy "see our quizzes" on public.quiz_rounds for select to authenticated
  using (couple_id = public.my_couple_id());

drop policy if exists "start a quiz" on public.quiz_rounds;
create policy "start a quiz" on public.quiz_rounds for insert to authenticated
  with check (couple_id = public.my_couple_id() and created_by = auth.uid());

drop policy if exists "see answers fairly" on public.quiz_answers;
create policy "see answers fairly" on public.quiz_answers for select to authenticated
  using (exists (select 1 from public.quiz_rounds r where r.id = round_id and r.couple_id = public.my_couple_id())
         and (user_id = auth.uid() or public.quiz_i_answered(round_id, q_index)));

drop policy if exists "answer" on public.quiz_answers;
create policy "answer" on public.quiz_answers for insert to authenticated
  with check (user_id = auth.uid()
              and exists (select 1 from public.quiz_rounds r where r.id = round_id and r.couple_id = public.my_couple_id()));

grant select, insert on public.quiz_rounds, public.quiz_answers to authenticated;
grant all on public.quiz_rounds, public.quiz_answers to service_role;
grant execute on function public.quiz_i_answered(uuid, int) to authenticated;
grant execute on function public.quiz_progress(timestamptz) to authenticated;
