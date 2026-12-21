-- ============================================================
--  Closer — together: leaving a pair, what's waiting for each of you
--  (red badges, turn reminders, the evening summary), head-to-head
--  scores and the activity feed.
--
--  Run in Supabase → SQL Editor LAST: after schema.sql, every game file
--  (daily-word.sql, quiz.sql, doodle.sql, pool.sql) and daily.sql.
--  Safe to run again.
-- ============================================================

-- ---------- Leaving a pair ----------
-- When someone leaves, everything you made together stays with the pair,
-- and the pair is closed: nobody new can join it and see that history.

alter table public.couples add column if not exists closed_at timestamptz;
alter table public.couples add column if not exists left_name text;

-- (Same as in schema.sql.)
create or replace function public.join_couple(code text)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select couple_id from profiles where id = auth.uid()) is not null then
    raise exception 'You are already paired';
  end if;
  select id into cid from couples where invite_code = upper(trim(code)) and closed_at is null;
  if cid is null then raise exception 'That code doesn''t match anything'; end if;
  if (select count(*) from profiles where couple_id = cid) >= 2 then
    raise exception 'That space already has two people in it';
  end if;
  update profiles set couple_id = cid where id = auth.uid();
  return cid;
end $$;

create or replace function public.leave_couple()
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid; nm text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select couple_id, display_name into cid, nm from profiles where id = auth.uid();
  if cid is null then raise exception 'You''re not paired with anyone'; end if;
  -- Unfinished pool games go to whoever stays.
  update pool_games
     set winner = (select p from unnest(players) p where p <> auth.uid() limit 1), turn = null, resigned = true, updated_at = now()
   where couple_id = cid and winner is null and auth.uid() = any(players);
  update couples set closed_at = coalesce(closed_at, now()), left_name = coalesce(left_name, nm) where id = cid;
  update profiles set couple_id = null where id = auth.uid();
end $$;

-- ---------- So a new pair can start the same day ----------

-- Daily Word: one game a day per pair.
do $$ begin
  if not exists (
    select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
     where c.conname = 'word_games_pkey' and a.attname = 'couple_id'
  ) then
    alter table public.word_games drop constraint if exists word_games_pkey;
    alter table public.word_games add constraint word_games_pkey primary key (couple_id, user_id, game_date);
  end if;
end $$;

-- (Same as in daily-word.sql.)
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

-- ---------- Notification settings ----------

alter table public.profiles add column if not exists remind_turns    boolean not null default true;
alter table public.profiles add column if not exists evening_summary boolean not null default true;
grant update (display_name, tz, remind_turns, evening_summary) on public.profiles to authenticated;

-- ---------- What's waiting ----------

-- When each of you last looked at the LockIt tab (so new photos can be counted).
create table if not exists public.seen_marks (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind    text not null check (kind in ('lockit')),
  seen_at timestamptz not null default now(),
  primary key (user_id, kind)
);
alter table public.seen_marks enable row level security;

create or replace function public.mark_seen(k text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into seen_marks (user_id, kind) values (auth.uid(), k)
    on conflict (user_id, kind) do update set seen_at = now();
end $$;

-- Reminders the server has already sent, so nothing is sent twice. Server only.
create table if not exists public.push_log (
  user_id uuid not null references auth.users(id) on delete cascade,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.push_log enable row level security;

-- Everything that's waiting for one person because of something their partner did.
--   lockit_live   the LockIt is going off and they haven't posted yet
--   lockit_photo  a LockIt from their partner they haven't looked at
--   words         their partner wrote today's words from the day, they haven't
--   know          their partner answered today's questions, they haven't guessed yet
--   know_judge    their partner wrote in guesses that they need to mark
--   word          their partner finished today's word, they haven't
--   quiz          a quiz their partner started, not finished yet
--   quiz_about    "how well do you know me?" their partner filled in, not guessed yet
--   doodle        a drawing waiting for their guess
--   pool          their shot
-- Server only: the app asks through my_inbox() below.
create or replace function public.inbox_for(u uuid)
returns table (kind text, ref text, since timestamptz, info text)
language sql stable security definer set search_path = public as $$
  with me as (select p.id, p.couple_id from profiles p where p.id = u and p.couple_id is not null),
  them as (select p.id from profiles p join me on p.couple_id = me.couple_id and p.id <> me.id),
  c as (select cc.id, cc.tz, cc.response_minutes from couples cc join me on cc.id = me.couple_id),
  today as (select (now() at time zone c.tz)::date as d from c)
  select x.kind, x.ref, x.since, x.info from (
    select 'lockit_live' as kind, lp.id::text as ref, lp.fires_at as since, null::text as info
      from lockit_prompts lp join c on lp.couple_id = c.id
     where exists (select 1 from them) and lp.sent and lp.fires_at <= now()
       and now() < lp.fires_at + make_interval(mins => c.response_minutes)
       and not exists (select 1 from lockit_photos ph where ph.couple_id = c.id and ph.user_id = u and ph.taken_at >= lp.fires_at)
    union all
    select 'lockit_photo', ph.id::text, ph.taken_at, ph.caption
      from lockit_photos ph join them on ph.user_id = them.id join me on ph.couple_id = me.couple_id
     where ph.taken_at > greatest(coalesce((select s.seen_at from seen_marks s where s.user_id = u and s.kind = 'lockit'),
                                           now() - interval '1 day'),
                                  now() - interval '3 days')
    union all
    select 'words', w.id::text, w.created_at, null
      from day_words w join them on w.user_id = them.id join me on w.couple_id = me.couple_id cross join today
     where w.word_date = today.d
       and not exists (select 1 from day_words m where m.couple_id = me.couple_id and m.user_id = u and m.word_date = today.d)
    union all
    select 'know', k.day::text, (select min(a.created_at) from know_answers a where a.couple_id = k.couple_id and a.user_id = them.id and a.day = k.day), null
      from know_days k join me on k.couple_id = me.couple_id cross join them cross join today
     where k.day = today.d
       and exists (select 1 from know_answers a where a.couple_id = k.couple_id and a.user_id = them.id and a.day = k.day)
       and not exists (select 1 from know_guesses g where g.couple_id = k.couple_id and g.guesser = u and g.day = k.day)
    union all
    select 'know_judge', g.day::text, max(g.created_at), count(*)::text
      from know_guesses g join them on g.guesser = them.id join me on g.couple_id = me.couple_id
      join know_answers x on x.couple_id = g.couple_id and x.user_id = u and x.day = g.day and x.q = g.q
     where g.verdict is null and g.day > now()::date - 7
     group by g.day
    union all
    select 'word', w.game_date::text, w.updated_at, null
      from word_games w join them on w.user_id = them.id join me on w.couple_id = me.couple_id cross join today
     where w.game_date = today.d and w.finished
       and not exists (select 1 from word_games m where m.couple_id = me.couple_id and m.user_id = u
                                                   and m.game_date = today.d and m.finished)
    union all
    select case r.kind when 'about' then 'quiz_about' else 'quiz' end, r.id::text, r.created_at, r.title
      from quiz_rounds r join them on r.created_by = them.id join me on r.couple_id = me.couple_id
     where r.created_at > now() - interval '7 days'
       and (select count(*) from quiz_answers a where a.round_id = r.id and a.user_id = u) < jsonb_array_length(r.questions)
       and (r.kind = 'trivia'
            or (select count(*) from quiz_answers a where a.round_id = r.id and a.user_id = r.subject) >= jsonb_array_length(r.questions))
    union all
    select 'doodle', d.id::text, d.created_at, null
      from doodles d join them on d.drawer = them.id join me on d.couple_id = me.couple_id
     where d.drawing_done and d.result is null
    union all
    select 'pool', g.id::text, g.updated_at, null
      from pool_games g join me on g.couple_id = me.couple_id join them on them.id = any(g.players)
     where g.winner is null and g.turn = u
  ) x
  order by x.since desc
$$;

-- What's waiting for me, and what's waiting for my person (so I know they owe me a turn).
create or replace function public.my_inbox()
returns table (who text, kind text, ref text, since timestamptz, info text)
language sql stable security definer set search_path = public as $$
  select 'me', i.kind, i.ref, i.since, i.info from public.inbox_for(auth.uid()) i
  union all
  select 'them', i.kind, i.ref, i.since, i.info
    from profiles p cross join lateral public.inbox_for(p.id) i
   where p.couple_id = public.my_couple_id() and p.id <> auth.uid() and i.kind <> 'lockit_photo'
$$;

-- ---------- Head to head ----------

create or replace function public.my_scoreboard()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  u uuid := auth.uid();
  cid uuid := public.my_couple_id();
  t uuid;
  out jsonb;
begin
  if cid is null then return null; end if;
  select id into t from profiles where couple_id = cid and id <> u;
  if t is null then return null; end if;

  with
  pool as (
    select count(*) filter (where winner = u) as a, count(*) filter (where winner = t) as b
      from pool_games where couple_id = cid and winner is not null and u = any(players) and t = any(players)
  ),
  doodle as (
    select coalesce(sum(case when drawer = u then points / 2 else points end), 0) as a,
           coalesce(sum(case when drawer = t then points / 2 else points end), 0) as b,
           count(*) filter (where result = 'solved') as solved, count(*) as played
      from doodles where couple_id = cid and result is not null and drawer in (u, t)
  ),
  word as (
    select count(*) filter (where m.solved and (not p.solved or cardinality(m.guesses) < cardinality(p.guesses))) as a,
           count(*) filter (where p.solved and (not m.solved or cardinality(p.guesses) < cardinality(m.guesses))) as b,
           count(*) filter (where m.solved = p.solved and (not m.solved or cardinality(m.guesses) = cardinality(p.guesses))) as ties
      from word_games m join word_games p on p.couple_id = m.couple_id and p.game_date = m.game_date
     where m.couple_id = cid and m.user_id = u and p.user_id = t and m.finished and p.finished
  ),
  totals as (
    select r.id, a.user_id, sum(a.points) as pts, count(*) as n, jsonb_array_length(r.questions) as q
      from quiz_rounds r join quiz_answers a on a.round_id = r.id
     where r.couple_id = cid and r.kind = 'trivia' and a.user_id in (u, t)
     group by r.id, a.user_id, r.questions
  ),
  quiz as (
    select count(*) filter (where m.pts > p.pts) as a, count(*) filter (where p.pts > m.pts) as b,
           count(*) filter (where p.pts = m.pts) as ties
      from totals m join totals p on p.id = m.id
     where m.user_id = u and p.user_id = t and m.n >= m.q and p.n >= p.q
  ),
  knows as (
    select count(*) filter (where a.user_id = u and a.correct) as a_right, count(*) filter (where a.user_id = u) as a_total,
           count(*) filter (where a.user_id = t and a.correct) as b_right, count(*) filter (where a.user_id = t) as b_total
      from quiz_rounds r join quiz_answers a on a.round_id = r.id
     where r.couple_id = cid and r.kind = 'about' and a.correct is not null
       and ((a.user_id = u and r.subject = t) or (a.user_id = t and r.subject = u))
  ),
  daily as (
    select coalesce(sum(case g.verdict when 'right' then 1 when 'close' then 0.5 else 0 end) filter (where g.guesser = u), 0) as a_right,
           count(*) filter (where g.guesser = u) as a_total,
           coalesce(sum(case g.verdict when 'right' then 1 when 'close' then 0.5 else 0 end) filter (where g.guesser = t), 0) as b_right,
           count(*) filter (where g.guesser = t) as b_total
      from know_guesses g where g.couple_id = cid and g.verdict is not null and g.guesser in (u, t)
  )
  select jsonb_build_object(
    'pool',   jsonb_build_array(pool.a, pool.b),
    'doodle', jsonb_build_array(doodle.a, doodle.b, doodle.solved, doodle.played),
    'word',   jsonb_build_array(word.a, word.b, word.ties),
    'quiz',   jsonb_build_array(quiz.a, quiz.b, quiz.ties),
    'knows',  jsonb_build_array(knows.a_right + daily.a_right, knows.a_total + daily.a_total,
                                knows.b_right + daily.b_right, knows.b_total + daily.b_total),
    'daily',  jsonb_build_array(daily.a_right, daily.a_total, daily.b_right, daily.b_total)
  ) into out
  from pool, doodle, word, quiz, knows, daily;
  return out;
end $$;

-- ---------- Activity ----------

create or replace function public.quiz_finished(r uuid, who uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select (select count(*) from quiz_answers a where a.round_id = r and a.user_id = who)
         >= (select jsonb_array_length(questions) from quiz_rounds where id = r)
$$;


-- The last few weeks of things you've both done, newest first.
create or replace function public.my_activity(lim int default 40)
returns table (at timestamptz, actor uuid, kind text, ref text, info jsonb)
language plpgsql stable security definer set search_path = public as $$
declare
  u uuid := auth.uid();
  cid uuid := public.my_couple_id();
  t uuid;
  since timestamptz := now() - interval '30 days';
begin
  if cid is null then return; end if;
  select id into t from profiles where couple_id = cid and id <> u;
  return query
  select x.at, x.actor, x.kind, x.ref, x.info from (
    select ph.taken_at as at, ph.user_id as actor, 'photo'::text as kind, ph.id::text as ref,
           jsonb_build_object('caption', ph.caption, 'on_time', ph.on_time, 'theme', ph.theme) as info
      from lockit_photos ph where ph.couple_id = cid and ph.taken_at > since
    union all
    select w.created_at, w.user_id, 'words', w.id::text, jsonb_build_object('kind', w.kind)
      from day_words w where w.couple_id = cid and w.created_at > since
    union all
    select min(a.created_at), a.user_id, 'know_answered', a.day::text, '{}'::jsonb
      from know_answers a where a.couple_id = cid and a.created_at > since group by a.user_id, a.day
    union all
    select max(g.created_at), g.guesser, 'know_guessed', g.day::text,
           jsonb_build_object('right', count(*) filter (where g.verdict = 'right'), 'close', count(*) filter (where g.verdict = 'close'),
                              'pending', count(*) filter (where g.verdict is null), 'total', count(*))
      from know_guesses g where g.couple_id = cid and g.created_at > since group by g.guesser, g.day
    union all
    select w.updated_at, w.user_id, 'word', w.game_date::text,
           jsonb_build_object('solved', w.solved, 'n', cardinality(w.guesses))
      from word_games w where w.couple_id = cid and w.finished and w.updated_at > since
    union all
    select r.created_at, r.created_by, 'quiz_start', r.id::text, jsonb_build_object('title', r.title, 'quiz', r.kind)
      from quiz_rounds r where r.couple_id = cid and r.created_at > since
    union all
    select max(a.created_at), a.user_id, 'quiz_done', r.id::text,
           jsonb_build_object('title', r.title, 'quiz', r.kind, 'about_me', r.subject = u,
             'points', case when a.user_id = u or public.quiz_finished(r.id, u) then sum(a.points) end,
             'right',  case when r.kind = 'about' then count(*) filter (where a.correct) end,
             'total',  jsonb_array_length(r.questions))
      from quiz_rounds r join quiz_answers a on a.round_id = r.id
     where r.couple_id = cid and r.created_at > since
       and not (r.kind = 'about' and a.user_id = r.subject)
     group by r.id, a.user_id
    having count(*) >= jsonb_array_length(r.questions)
    union all
    select d.created_at, d.drawer, 'doodle_drawn', d.id::text, '{}'::jsonb
      from doodles d where d.couple_id = cid and d.drawing_done and d.created_at > since
    union all
    select d.finished_at, case when d.drawer = u then t else u end, 'doodle_result', d.id::text,
           jsonb_build_object('result', d.result, 'points', d.points, 'word', w.word)
      from doodles d left join doodle_words w on w.doodle_id = d.id
     where d.couple_id = cid and d.result is not null and d.finished_at > since and d.drawer in (u, t)
    union all
    select g.created_at, g.players[1], 'pool_new', g.id::text, '{}'::jsonb
      from pool_games g where g.couple_id = cid and g.created_at > since
    union all
    select g.updated_at, g.winner, 'pool_win', g.id::text, jsonb_build_object('resigned', g.resigned)
      from pool_games g where g.couple_id = cid and g.winner is not null and g.updated_at > since
  ) x
  where x.actor in (u, t)
  order by x.at desc
  limit greatest(1, least(coalesce(lim, 40), 100));
end $$;

-- ---------- Access ----------

grant all on public.seen_marks, public.push_log to service_role;
revoke execute on function public.inbox_for(uuid) from public, anon, authenticated;
revoke execute on function public.quiz_finished(uuid, uuid) from public, anon, authenticated;
grant execute on function public.inbox_for(uuid), public.quiz_finished(uuid, uuid) to service_role;
grant execute on function public.join_couple(text), public.leave_couple(),
  public.word_partner_games(date), public.mark_seen(text), public.my_inbox(), public.my_scoreboard(), public.my_activity(int)
  to authenticated;
