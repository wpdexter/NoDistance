-- ============================================================
--  Closer — daily things:
--    • LockIt prompts: each day's LockIt comes with something to snap
--      ("something you ate", "a cool outfit"…). This replaces Daily Snap,
--      and any Daily Snap photos you took move into LockIt.
--    • Words from the day: something you thought, heard or saw today.
--      Theirs stays hidden until you've written yours.
--    • Getting to know you: 3 questions a day. Answer for yourself, then
--      guess their answers.
--
--  Run in Supabase → SQL Editor after schema.sql and the game files,
--  then run together.sql again. Safe to run again.
-- ============================================================

-- "Today" in the couple's home time zone.
create or replace function public.couple_today()
returns date language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select tz from couples where id = public.my_couple_id()), 'UTC'))::date
$$;

-- ================= LockIt prompts =================

create table if not exists public.lockit_themes (theme text primary key);
alter table public.lockit_themes enable row level security;
insert into public.lockit_themes (theme) values
  ('Something you ate today'),
  ('A cool outfit (yours or a stranger''s)'),
  ('What you''re drinking'),
  ('What''s in your hand right now'),
  ('Something that made you laugh today'),
  ('Your outfit, head to toe'),
  ('The nearest thing that''s blue'),
  ('Something you''d never throw away'),
  ('Your favourite thing you''re wearing'),
  ('Something you''re looking forward to'),
  ('The last thing you cooked or ordered'),
  ('Your work or study view'),
  ('A tiny treat you had today'),
  ('Your best angle'),
  ('Something blue'),
  ('Your view right now'),
  ('Your shoes'),
  ('Something that made you smile'),
  ('The sky where you are'),
  ('Your favourite mug'),
  ('Something that reminds you of me'),
  ('Your hands'),
  ('A shadow'),
  ('Something red'),
  ('What''s on your desk'),
  ('Your messiest corner'),
  ('Something old'),
  ('Something tiny'),
  ('The best thing you saw today'),
  ('A reflection'),
  ('Something green'),
  ('Your walk today'),
  ('Something you''re grateful for'),
  ('Your bedside table'),
  ('Something round'),
  ('The light right now'),
  ('A door'),
  ('Your favourite spot at home'),
  ('Something yellow'),
  ('Your face, no filter'),
  ('Something that smells good'),
  ('A sign or a word'),
  ('Your snack of choice'),
  ('Something soft'),
  ('What''s in your fridge'),
  ('Somewhere you sat today'),
  ('A pattern'),
  ('Your weather'),
  ('Something you made'),
  ('Something pink'),
  ('Your socks'),
  ('An animal (any animal)'),
  ('Something that needs fixing'),
  ('The view from a window'),
  ('A plant'),
  ('Something you''d buy me'),
  ('What you''re reading or watching'),
  ('Your phone wallpaper'),
  ('Something orange'),
  ('Your keys'),
  ('A stranger''s dog'),
  ('Something that made you think of us'),
  ('Your silliest face'),
  ('A cloud'),
  ('Something purple'),
  ('Your playlist right now'),
  ('The last thing you bought'),
  ('Something sparkly'),
  ('A street near you'),
  ('Your pillow'),
  ('A flower'),
  ('Something with a heart shape in it'),
  ('Your favourite colour, found outside'),
  ('The ceiling above you'),
  ('Your bag and what''s in it'),
  ('Something cosy'),
  ('A tree'),
  ('Your lunch spot'),
  ('Something you''d show me if I were there'),
  ('Something that''s been there forever'),
  ('Your hair today'),
  ('Something tasty'),
  ('A number you can see'),
  ('Something you''re proud of'),
  ('The floor beneath you'),
  ('Something black and white'),
  ('Your journey somewhere'),
  ('A puddle, river or sea'),
  ('Something you can''t stop looking at'),
  ('Your favourite jumper'),
  ('A piece of art'),
  ('Something that''s on its way out'),
  ('Something new'),
  ('The inside of a shop'),
  ('A tiny detail no one notices'),
  ('Your coffee or tea order'),
  ('Something that makes noise'),
  ('Something that would make me laugh'),
  ('Your nails'),
  ('A bike, car or bus'),
  ('The most beautiful thing nearby'),
  ('A wall'),
  ('Your favourite snack drawer'),
  ('Something fluffy'),
  ('A candle or a lamp'),
  ('Something with wheels'),
  ('A building you like'),
  ('Something you used today'),
  ('A photo of a photo'),
  ('Something heavy'),
  ('Your toothbrush (yes really)'),
  ('A smile (yours or a stranger''s)'),
  ('Something from your childhood'),
  ('Your fridge magnets'),
  ('An empty chair'),
  ('Something white'),
  ('Today''s weather, in one thing'),
  ('The best light in your room'),
  ('Something that''s yours alone'),
  ('A footprint or a trace'),
  ('Your water bottle'),
  ('Something round and something square'),
  ('A queue'),
  ('Something growing'),
  ('A mirror selfie'),
  ('Your spot on the sofa'),
  ('Something glittery or shiny'),
  ('A view from up high'),
  ('A view from down low'),
  ('Something in a box'),
  ('Your hand doing a peace sign'),
  ('The street sign where you are'),
  ('Something brown'),
  ('Your bed, unmade or not'),
  ('Something with a face'),
  ('Something you''d want to share with me'),
  ('The last page you read'),
  ('A place you''d take me'),
  ('A sweet treat'),
  ('Your favourite thing in your town'),
  ('Something lost or found'),
  ('A piece of rubbish with a story')
on conflict (theme) do nothing;

alter table public.lockit_prompts add column if not exists theme text;
alter table public.lockit_photos  add column if not exists theme text;

-- A prompt this couple hasn't had recently.
create or replace function public.lockit_pick_theme(cid uuid)
returns text language sql volatile security definer set search_path = public as $$
  select coalesce(
    (select t.theme from lockit_themes t
      where t.theme not in (select p.theme from lockit_prompts p
                             where p.couple_id = cid and p.theme is not null
                             order by p.prompt_date desc limit 100)
      order by random() limit 1),
    (select theme from lockit_themes order by random() limit 1))
$$;

create or replace function public.lockit_prompt_theme()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.theme := coalesce(new.theme, public.lockit_pick_theme(new.couple_id));
  return new;
end $$;
drop trigger if exists lockit_prompt_theme on public.lockit_prompts;
create trigger lockit_prompt_theme before insert on public.lockit_prompts
  for each row execute function public.lockit_prompt_theme();

-- Today's LockIt, if it's already scheduled but hasn't gone off, gets a prompt too.
update public.lockit_prompts set theme = public.lockit_pick_theme(couple_id) where theme is null and not sent;

-- (Same as in schema.sql.) Each photo is stamped with the LockIt it answers, and that day's prompt.
create or replace function public.stamp_lockit_photo()
returns trigger language plpgsql security definer set search_path = public as $$
declare p record;
begin
  new.taken_at := now();
  new.reaction := null;
  select lp.id, lp.fires_at, lp.prompt_date, lp.theme, c.response_minutes, c.tz into p
    from public.lockit_prompts lp join public.couples c on c.id = lp.couple_id
   where lp.couple_id = new.couple_id and lp.sent and lp.fires_at <= now()
   order by lp.fires_at desc limit 1;
  if found then
    new.prompt_id := p.id;
    new.on_time := now() <= p.fires_at + make_interval(mins => p.response_minutes);
    new.theme := case when p.prompt_date = (now() at time zone p.tz)::date then p.theme end;
  else
    new.prompt_id := null;
    new.on_time := false;
    new.theme := null;
  end if;
  return new;
end $$;

-- Daily Snap photos become LockIts (same files, same day, same theme and reaction).
do $$ begin
  if to_regclass('public.snaps') is not null then
    alter table public.lockit_photos disable trigger lockit_photo_stamp;
    insert into public.lockit_photos (couple_id, user_id, storage_path, caption, taken_at, on_time, reaction, theme)
      select s.couple_id, s.user_id, s.storage_path, s.caption, s.created_at, false, s.reaction, s.theme
        from public.snaps s
       where not exists (select 1 from public.lockit_photos p where p.storage_path = s.storage_path);
    alter table public.lockit_photos enable trigger lockit_photo_stamp;
  end if;
end $$;

-- Their files stay where they are (snaps/<couple>/<person>/…), readable by the pair like any LockIt.
drop policy if exists "snaps upload" on storage.objects;
drop policy if exists "snaps read" on storage.objects;
drop policy if exists "snaps delete" on storage.objects;
drop policy if exists "old snaps read" on storage.objects;
create policy "old snaps read" on storage.objects for select to authenticated
  using (bucket_id = 'lockit' and (storage.foldername(name))[1] = 'snaps'
         and (storage.foldername(name))[2] = public.my_couple_id()::text);
drop policy if exists "old snaps delete" on storage.objects;
create policy "old snaps delete" on storage.objects for delete to authenticated
  using (bucket_id = 'lockit' and (storage.foldername(name))[1] = 'snaps'
         and (storage.foldername(name))[3] = auth.uid()::text);

-- ================= Words from the day =================

create table if not exists public.day_words (
  id         uuid primary key default gen_random_uuid(),
  couple_id  uuid not null references public.couples(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  word_date  date not null,
  kind       text not null default 'thought' check (kind in ('thought', 'heard', 'saw')),
  body       text not null check (char_length(btrim(body)) between 1 and 600),
  reaction   text check (char_length(reaction) <= 8),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint day_words_one_a_day unique (couple_id, user_id, word_date)
);
create index if not exists day_words_couple on public.day_words (couple_id, word_date desc);

create or replace function public.words_i_wrote(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from day_words where couple_id = public.my_couple_id() and user_id = auth.uid() and word_date = d)
$$;

-- Has my person written theirs for a day? (So you know they're waiting, without seeing it.)
create or replace function public.words_partner_done(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from day_words where couple_id = public.my_couple_id() and user_id <> auth.uid() and word_date = d)
$$;

-- Write (or rewrite) today's. Once theirs is in too, both are locked.
create or replace function public.words_post(k text, b text)
returns public.day_words language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_couple_id(); d date := public.couple_today(); r public.day_words;
begin
  if cid is null then raise exception 'Pair up first'; end if;
  if char_length(btrim(coalesce(b, ''))) = 0 then raise exception 'Write something first'; end if;
  if exists (select 1 from day_words where couple_id = cid and user_id = auth.uid() and word_date = d)
     and public.words_partner_done(d) then
    raise exception 'Theirs is in now, so yours is locked';
  end if;
  insert into day_words (couple_id, user_id, word_date, kind, body)
  values (cid, auth.uid(), d, coalesce(k, 'thought'), left(btrim(b), 600))
  on conflict (couple_id, user_id, word_date)
    do update set kind = excluded.kind, body = excluded.body, updated_at = now()
  returning * into r;
  return r;
end $$;

create or replace function public.words_react(w uuid, e text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update day_words set reaction = nullif(e, '')
   where id = w and couple_id = public.my_couple_id() and user_id <> auth.uid()
     and (word_date < public.couple_today() or public.words_i_wrote(word_date));
  if not found then raise exception 'You can''t react to that one'; end if;
end $$;

alter table public.day_words enable row level security;
drop policy if exists "see words fairly" on public.day_words;
create policy "see words fairly" on public.day_words for select to authenticated
  using (couple_id = public.my_couple_id()
         and (user_id = auth.uid() or word_date < public.couple_today() or public.words_i_wrote(word_date)));

-- ================= Getting to know you =================
-- The questions live in the app (js/games/know-bank.js); the database keeps which
-- ones were asked each day, everyone's answers and guesses, and who got what right.

create table if not exists public.know_days (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  day        date not null,
  qids       text[] not null check (cardinality(qids) between 1 and 5),
  created_at timestamptz not null default now(),
  primary key (couple_id, day)
);

create table if not exists public.know_answers (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  day        date not null,
  q          int  not null,
  choice     int,
  custom     text check (char_length(custom) between 1 and 120),
  created_at timestamptz not null default now(),
  primary key (couple_id, user_id, day, q),
  check ((choice is null) <> (custom is null))
);

create table if not exists public.know_guesses (
  couple_id  uuid not null references public.couples(id) on delete cascade,
  guesser    uuid not null references auth.users(id) on delete cascade,
  day        date not null,
  q          int  not null,
  choice     int,
  text_guess text check (char_length(text_guess) between 1 and 120),
  verdict    text check (verdict in ('right', 'close', 'wrong')),
  judged_at  timestamptz,
  created_at timestamptz not null default now(),
  primary key (couple_id, guesser, day, q),
  check ((choice is null) <> (text_guess is null))
);

-- No direct access: everything goes through the functions below, which keep answers hidden until it's fair.
alter table public.know_days    enable row level security;
alter table public.know_answers enable row level security;
alter table public.know_guesses enable row level security;

create or replace function public.know_partner()
returns uuid language sql stable security definer set search_path = public as $$
  select id from profiles where couple_id = public.my_couple_id() and id <> auth.uid() limit 1
$$;

-- Today's questions. The first of you to open them fixes the set for the day.
create or replace function public.know_start(proposed text[])
returns text[] language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_couple_id(); d date := public.couple_today(); out text[];
begin
  if cid is null then raise exception 'Pair up first'; end if;
  if cardinality(proposed) not between 1 and 5 or exists (select 1 from unnest(proposed) x where x !~ '^k[0-9]{3}$') then
    raise exception 'Bad questions';
  end if;
  insert into know_days (couple_id, day, qids) values (cid, d, proposed) on conflict do nothing;
  select qids into out from know_days where couple_id = cid and day = d;
  return out;
end $$;

-- Mark a guess automatically when both picked from the list; anything written in waits for the answerer.
create or replace function public.know_auto(gc int, gt text, ac int, acu text)
returns text language sql immutable as $$
  select case when gc is not null and ac is not null then (case when gc = ac then 'right' else 'wrong' end) end
$$;

-- My answers for today: [{"choice": 2} or {"custom": "…"}], one per question.
create or replace function public.know_answer(a jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_couple_id(); d date := public.couple_today(); n int; i int; e jsonb; them uuid := public.know_partner();
begin
  select cardinality(qids) into n from know_days where couple_id = cid and day = d;
  if n is null then raise exception 'Open today''s questions first'; end if;
  if jsonb_typeof(a) <> 'array' or jsonb_array_length(a) <> n then raise exception 'Answer every question'; end if;
  if exists (select 1 from know_answers where couple_id = cid and user_id = auth.uid() and day = d) then
    raise exception 'You''ve already answered today''s';
  end if;
  for i in 0 .. n - 1 loop
    e := a -> i;
    if (e ? 'choice') = (e ? 'custom') then raise exception 'Pick one answer for each question'; end if;
    if e ? 'choice' and ((e ->> 'choice')::int not between 0 and 3) then raise exception 'Bad answer'; end if;
    insert into know_answers (couple_id, user_id, day, q, choice, custom)
    values (cid, auth.uid(), d, i, (e ->> 'choice')::int, nullif(left(btrim(e ->> 'custom'), 120), ''));
  end loop;
  -- They may have guessed already: mark what can be marked.
  update know_guesses g set verdict = public.know_auto(g.choice, g.text_guess, x.choice, x.custom)
    from know_answers x
   where g.couple_id = cid and g.guesser = them and g.day = d and g.verdict is null
     and x.couple_id = cid and x.user_id = auth.uid() and x.day = d and x.q = g.q;
end $$;

-- My guesses at their answers for today: [{"choice": 1} or {"text": "…"}]. You answer yours first.
create or replace function public.know_guess(g jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_couple_id(); d date := public.couple_today(); n int; i int; e jsonb; them uuid := public.know_partner();
begin
  select cardinality(qids) into n from know_days where couple_id = cid and day = d;
  if n is null then raise exception 'Open today''s questions first'; end if;
  if (select count(*) from know_answers where couple_id = cid and user_id = auth.uid() and day = d) < n then
    raise exception 'Answer yours first';
  end if;
  if exists (select 1 from know_guesses where couple_id = cid and guesser = auth.uid() and day = d) then
    raise exception 'You''ve already guessed today''s';
  end if;
  if jsonb_typeof(g) <> 'array' or jsonb_array_length(g) <> n then raise exception 'Guess every question'; end if;
  for i in 0 .. n - 1 loop
    e := g -> i;
    if (e ? 'choice') = (e ? 'text') then raise exception 'One guess for each question'; end if;
    if e ? 'choice' and ((e ->> 'choice')::int not between 0 and 3) then raise exception 'Bad guess'; end if;
    insert into know_guesses (couple_id, guesser, day, q, choice, text_guess, verdict)
    select cid, auth.uid(), d, i, (e ->> 'choice')::int, nullif(left(btrim(e ->> 'text'), 120), ''),
           (select public.know_auto((e ->> 'choice')::int, e ->> 'text', x.choice, x.custom)
              from know_answers x where x.couple_id = cid and x.user_id = them and x.day = d and x.q = i);
  end loop;
end $$;

-- Mark one of their guesses at my answers (when either of us wrote something in).
create or replace function public.know_judge(d date, qn int, v text)
returns void language plpgsql security definer set search_path = public as $$
declare cid uuid := public.my_couple_id();
begin
  if v not in ('right', 'close', 'wrong') then raise exception 'Right, close or wrong?'; end if;
  update know_guesses g set verdict = v, judged_at = now()
    from know_answers x
   where g.couple_id = cid and g.guesser = public.know_partner() and g.day = d and g.q = qn
     and x.couple_id = cid and x.user_id = auth.uid() and x.day = d and x.q = qn
     and (x.custom is not null or g.text_guess is not null);
  if not found then raise exception 'Nothing to mark there'; end if;
end $$;

-- Everything I'm allowed to see, one row per day, newest first.
--   Their answers show once I've guessed (or the day is over).
--   Their guesses at mine show as soon as they've made them.
create or replace function public.know_view(since date)
returns setof jsonb language plpgsql stable security definer set search_path = public as $$
declare cid uuid := public.my_couple_id(); me uuid := auth.uid(); them uuid := public.know_partner(); today date := public.couple_today();
begin
  if cid is null then return; end if;
  return query
  select jsonb_build_object(
    'day', k.day,
    'qids', to_jsonb(k.qids),
    'mine', (select coalesce(jsonb_agg(jsonb_build_object('q', a.q, 'choice', a.choice, 'custom', a.custom) order by a.q), '[]')
               from know_answers a where a.couple_id = cid and a.user_id = me and a.day = k.day),
    'my_guesses', (select coalesce(jsonb_agg(jsonb_build_object('q', g.q, 'choice', g.choice, 'text', g.text_guess, 'verdict', g.verdict) order by g.q), '[]')
               from know_guesses g where g.couple_id = cid and g.guesser = me and g.day = k.day),
    'they_answered', exists (select 1 from know_answers a where a.couple_id = cid and a.user_id = them and a.day = k.day),
    'they_guessed', exists (select 1 from know_guesses g where g.couple_id = cid and g.guesser = them and g.day = k.day),
    'theirs', case when k.day < today or exists (select 1 from know_guesses g where g.couple_id = cid and g.guesser = me and g.day = k.day)
                then (select coalesce(jsonb_agg(jsonb_build_object('q', a.q, 'choice', a.choice, 'custom', a.custom) order by a.q), '[]')
                        from know_answers a where a.couple_id = cid and a.user_id = them and a.day = k.day) end,
    'their_guesses', (select coalesce(jsonb_agg(jsonb_build_object('q', g.q, 'choice', g.choice, 'text', g.text_guess, 'verdict', g.verdict) order by g.q), '[]')
               from know_guesses g where g.couple_id = cid and g.guesser = them and g.day = k.day)
  )
  from know_days k
  where k.couple_id = cid and k.day >= since
  order by k.day desc;
end $$;

-- ================= Access =================

grant select on public.day_words to authenticated;
grant all on public.lockit_themes, public.day_words, public.know_days, public.know_answers, public.know_guesses to service_role;
revoke execute on function public.lockit_pick_theme(uuid) from public, anon, authenticated;
grant execute on function public.couple_today(), public.words_i_wrote(date), public.words_partner_done(date),
  public.words_post(text, text), public.words_react(uuid, text), public.know_partner(), public.know_start(text[]),
  public.know_answer(jsonb), public.know_guess(jsonb), public.know_judge(date, int, text), public.know_view(date),
  public.know_auto(int, text, int, text)
  to authenticated;
