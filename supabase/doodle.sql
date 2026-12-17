-- ============================================================
--  Doodle Guess: one of you draws, the other guesses.
--  Run once in Supabase → SQL Editor (after schema.sql). Safe to run again.
--
--  The word lives in its own table that the guesser can't read until the
--  round is over. Guesses are checked here on the server, and the clock
--  starts on the server when the guesser first opens the drawing.
-- ============================================================

create table if not exists public.doodles (
  id               uuid primary key default gen_random_uuid(),
  couple_id        uuid not null references public.couples(id) on delete cascade,
  drawer           uuid not null references auth.users(id) on delete cascade,
  mask             text not null,                        -- the word with letters hidden, e.g. "_____ ___"
  strokes          jsonb not null default '[]'::jsonb,   -- the drawing, with timings, so it can be replayed
  draw_ms          int  not null default 0,              -- how long they've spent drawing
  drawing_done     boolean not null default false,
  thumb            text,                                 -- small picture of the finished drawing
  guess_started_at timestamptz,                          -- when the guesser first saw it (their clock)
  guesses          jsonb not null default '[]'::jsonb,   -- [{g, ms, v}] v = right / close / wrong
  result           text check (result in ('solved', 'gave_up')),
  points           int,                                  -- the guesser's points (the drawer gets half)
  finished_at      timestamptz,
  created_at       timestamptz not null default now()
);
create index if not exists doodles_couple on public.doodles (couple_id, created_at desc);

create table if not exists public.doodle_words (
  doodle_id uuid primary key references public.doodles(id) on delete cascade,
  word      text not null
);

-- ---------- helpers ----------

create or replace function public.doodle_norm(w text)
returns text language sql immutable as $$
  select regexp_replace(regexp_replace(lower(trim(w)), '^(a|an|the) ', ''), '[^[:alnum:]]', '', 'g')
$$;

create or replace function public.doodle_mask(w text)
returns text language sql immutable as $$
  select regexp_replace(w, '[[:alnum:]]', '_', 'g')
$$;

-- Edit distance, for "so close!" (no extension needed).
create or replace function public.doodle_lev(a text, b text)
returns int language plpgsql immutable as $$
declare
  la int := length(a); lb int := length(b);
  prev int[]; cur int[]; i int; j int;
begin
  if la = 0 then return lb; end if;
  if lb = 0 then return la; end if;
  prev := array(select generate_series(0, lb));
  for i in 1..la loop
    cur := array[i];
    for j in 1..lb loop
      cur := cur || least(cur[j] + 1, prev[j + 1] + 1, prev[j] + case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end);
    end loop;
    prev := cur;
  end loop;
  return prev[lb + 1];
end $$;

-- What the guesser may see: the word with letters slowly revealed over time
-- (one at 45s, 75s and 105s, never more than half), or the whole word once it's over.
create or replace function public.doodle_view(d public.doodles)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  w text; e int; n int; letters int; shown text := ''; ch text; k int := 0;
  reveal int[];
begin
  select word into w from doodle_words where doodle_id = d.id;
  e := case when d.guess_started_at is null then 0
            else (extract(epoch from coalesce(d.finished_at, now()) - d.guess_started_at) * 1000)::int end;
  if d.result is not null then
    return jsonb_build_object('mask', w, 'word', w, 'elapsed_ms', e, 'result', d.result, 'points', d.points);
  end if;
  letters := length(regexp_replace(w, '[^[:alnum:]]', '', 'g'));
  n := least(case when e >= 105000 then 3 when e >= 75000 then 2 when e >= 45000 then 1 else 0 end, letters / 2);
  -- Which letters get revealed is fixed per drawing, so it doesn't change between looks.
  select coalesce(array_agg(i order by md5(d.id::text || i::text)), '{}') into reveal
    from generate_series(1, length(w)) i where substr(w, i, 1) ~ '[[:alnum:]]';
  reveal := reveal[1:n];
  for k in 1..length(w) loop
    ch := substr(w, k, 1);
    shown := shown || case when ch !~ '[[:alnum:]]' then ch when k = any(reveal) then ch else '_' end;
  end loop;
  return jsonb_build_object('mask', shown, 'elapsed_ms', e, 'result', null, 'points', null);
end $$;

-- ---------- drawing ----------

create or replace function public.doodle_start(w text)
returns public.doodles language plpgsql security definer set search_path = public as $$
declare
  c uuid := public.my_couple_id();
  clean text := regexp_replace(trim(coalesce(w, '')), '\s+', ' ', 'g');
  d public.doodles;
begin
  if c is null then raise exception 'Pair up first'; end if;
  if char_length(clean) > 30 or char_length(doodle_norm(clean)) < 2 or clean !~ '^[[:alnum:] ''-]+$' then
    raise exception 'Use 2 to 30 letters (spaces and dashes are fine)';
  end if;
  insert into doodles (couple_id, drawer, mask) values (c, auth.uid(), doodle_mask(clean)) returning * into d;
  insert into doodle_words (doodle_id, word) values (d.id, clean);
  return d;
end $$;

create or replace function public.doodle_save(d uuid, s jsonb, ms int, done boolean, pic text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if jsonb_typeof(s) <> 'array' or octet_length(s::text) > 600000 then raise exception 'That drawing is too big'; end if;
  if pic is not null and (octet_length(pic) > 120000 or pic !~ '^data:image/(jpeg|png);base64,') then raise exception 'Bad picture'; end if;
  update doodles
     set strokes = s, draw_ms = least(greatest(coalesce(ms, 0), 0), 3600000),
         drawing_done = coalesce(done, false), thumb = coalesce(pic, thumb)
   where id = d and drawer = auth.uid() and not drawing_done;
  if not found then raise exception 'That drawing can''t be changed now'; end if;
end $$;

-- Throw away a drawing nobody has started guessing yet.
create or replace function public.doodle_discard(d uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from doodles where id = d and drawer = auth.uid() and guess_started_at is null and result is null;
  if not found then raise exception 'That one can''t be deleted now'; end if;
end $$;

-- ---------- guessing ----------

create or replace function public.doodle_open(d uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.doodles;
begin
  select * into r from doodles where id = d and couple_id = public.my_couple_id() for update;
  if not found then raise exception 'That drawing isn''t here any more'; end if;
  if r.drawer = auth.uid() then raise exception 'That''s your own drawing'; end if;
  if r.result is null and r.guess_started_at is null then
    update doodles set guess_started_at = now() where id = d returning * into r;
  end if;
  return doodle_view(r);
end $$;

create or replace function public.doodle_guess(d uuid, g text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  r public.doodles; w text; ng text; nw text; e int; v text; pts int;
begin
  select * into r from doodles where id = d and couple_id = public.my_couple_id() for update;
  if not found then raise exception 'That drawing isn''t here any more'; end if;
  if r.drawer = auth.uid() then raise exception 'That''s your own drawing'; end if;
  if r.result is not null then return jsonb_build_object('verdict', 'over', 'view', doodle_view(r)); end if;
  if jsonb_array_length(r.guesses) >= 80 then raise exception 'That''s a lot of guesses! Maybe give up on this one?'; end if;
  g := left(regexp_replace(trim(coalesce(g, '')), '\s+', ' ', 'g'), 40);
  ng := doodle_norm(g);
  if ng = '' then raise exception 'Type a guess'; end if;
  if r.guess_started_at is null then
    update doodles set guess_started_at = now() where id = d returning * into r;
  end if;

  select word into w from doodle_words where doodle_id = d;
  nw := doodle_norm(w);
  e := (extract(epoch from now() - r.guess_started_at) * 1000)::int;
  if ng in (nw, nw || 's', nw || 'es') or nw in (ng || 's', ng || 'es') then v := 'right';
  elsif length(nw) >= 4 and doodle_lev(ng, nw) <= (case when length(nw) >= 8 then 2 else 1 end) then v := 'close';
  else v := 'wrong';
  end if;
  pts := case when v = 'right' then greatest(100, 1000 - (e / 200)) end;   -- 1000, losing 5 a second, never below 100

  update doodles
     set guesses = guesses || jsonb_build_array(jsonb_build_object('g', g, 'ms', e, 'v', v)),
         result = case when v = 'right' then 'solved' end,
         points = pts,
         finished_at = case when v = 'right' then now() end
   where id = d returning * into r;
  return jsonb_build_object('verdict', v, 'view', doodle_view(r));
end $$;

create or replace function public.doodle_give_up(d uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.doodles;
begin
  update doodles set result = 'gave_up', points = 0, finished_at = now(), guess_started_at = coalesce(guess_started_at, now())
   where id = d and couple_id = public.my_couple_id() and drawer <> auth.uid() and result is null
  returning * into r;
  if not found then
    select * into r from doodles where id = d and couple_id = public.my_couple_id();
    if not found then raise exception 'That drawing isn''t here any more'; end if;
  end if;
  return doodle_view(r);
end $$;

-- ---------- who can see what ----------

alter table public.doodles      enable row level security;
alter table public.doodle_words enable row level security;

drop policy if exists "see our doodles" on public.doodles;
create policy "see our doodles" on public.doodles for select to authenticated
  using (couple_id = public.my_couple_id());

-- The drawer always knows the word; the guesser only once the round is over.
drop policy if exists "see the word when it's fair" on public.doodle_words;
create policy "see the word when it's fair" on public.doodle_words for select to authenticated
  using (exists (select 1 from public.doodles d where d.id = doodle_id and d.couple_id = public.my_couple_id()
                 and (d.drawer = auth.uid() or d.result is not null)));

-- No direct inserts or updates: everything goes through the functions above.
grant select on public.doodles, public.doodle_words to authenticated;
grant all on public.doodles, public.doodle_words to service_role;
revoke execute on function public.doodle_view(public.doodles) from public, anon, authenticated;
grant execute on function public.doodle_start(text), public.doodle_save(uuid, jsonb, int, boolean, text),
  public.doodle_discard(uuid), public.doodle_open(uuid), public.doodle_guess(uuid, text), public.doodle_give_up(uuid)
  to authenticated;
