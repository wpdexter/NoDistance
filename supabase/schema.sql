-- ============================================================
--  LockIt — database setup
--  Paste this whole file into Supabase → SQL Editor → Run.
--  Safe to run again: it only creates things that are missing.
-- ============================================================

-- ---------- Tables ----------

create table if not exists public.couples (
  id               uuid primary key default gen_random_uuid(),
  invite_code      text unique not null,
  created_by       uuid references auth.users(id) on delete set null,
  tz               text not null default 'UTC',     -- the "home" timezone used to decide what "today" is
  window_start     int  not null default 9,         -- LockIt can fire from this hour…
  window_end       int  not null default 22,        -- …until this hour (local time, for both of you if possible)
  response_minutes int  not null default 5,         -- how long you have to be "on time"
  created_at       timestamptz not null default now(),
  closed_at        timestamptz,                     -- set when one of you leaves: nobody new can join
  left_name        text                             -- the name of whoever left
);

create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Me',
  couple_id    uuid references public.couples(id) on delete set null,
  tz           text not null default 'UTC',
  remind_turns    boolean not null default true,    -- remind me when a turn has waited a while
  evening_summary boolean not null default true,    -- one push in the evening if anything's waiting
  created_at   timestamptz not null default now()
);

create table if not exists public.lockit_prompts (
  id          uuid primary key default gen_random_uuid(),
  couple_id   uuid not null references public.couples(id) on delete cascade,
  prompt_date date not null,
  fires_at    timestamptz not null,
  sent        boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (couple_id, prompt_date)
);

create table if not exists public.lockit_photos (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references public.couples(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  storage_path text not null,
  caption      text check (char_length(caption) <= 200),
  taken_at     timestamptz not null default now(),
  prompt_id    uuid references public.lockit_prompts(id) on delete set null,
  on_time      boolean not null default false,
  reaction     text check (char_length(reaction) <= 16)
);
create index if not exists lockit_photos_couple_taken on public.lockit_photos (couple_id, taken_at desc);

create table if not exists public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users(id) on delete cascade,
  endpoint   text unique not null,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.widget_tokens (
  user_id uuid primary key references auth.users(id) on delete cascade,
  token   text unique not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
);

-- Columns added after the first version (so running this again on an older database works too).
alter table public.couples  add column if not exists closed_at timestamptz;
alter table public.couples  add column if not exists left_name text;
alter table public.profiles add column if not exists remind_turns    boolean not null default true;
alter table public.profiles add column if not exists evening_summary boolean not null default true;
alter table public.lockit_prompts add column if not exists theme text;   -- the day's prompt: "something you ate"…
alter table public.lockit_photos  add column if not exists theme text;   -- the prompt this photo answers

-- ---------- Helpers ----------

-- The couple the signed-in user belongs to (security definer so policies don't recurse).
create or replace function public.my_couple_id()
returns uuid language sql stable security definer set search_path = public as $$
  select couple_id from public.profiles where id = auth.uid()
$$;

-- Make a profile automatically whenever someone signs up.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data->>'name'), ''), 'Me'))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Stamp each photo server-side: link it to the latest LockIt, decide if it was on time,
-- and note that day's prompt (prompts come from daily.sql).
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

drop trigger if exists lockit_photo_stamp on public.lockit_photos;
create trigger lockit_photo_stamp before insert on public.lockit_photos
  for each row execute function public.stamp_lockit_photo();

-- ---------- Pairing ----------

create or replace function public.create_couple(home_tz text default 'UTC')
returns public.couples language plpgsql security definer set search_path = public as $$
declare c public.couples; code text; alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if (select couple_id from profiles where id = auth.uid()) is not null then
    raise exception 'You are already paired';
  end if;
  loop
    code := '';
    for i in 1..6 loop
      code := code || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    exit when not exists (select 1 from couples where invite_code = code);
  end loop;
  insert into couples (invite_code, created_by, tz) values (code, auth.uid(), coalesce(home_tz, 'UTC'))
    returning * into c;
  update profiles set couple_id = c.id where id = auth.uid();
  return c;
end $$;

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

-- ---------- Small actions ----------

create or replace function public.react_to_photo(photo uuid, emoji text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update lockit_photos set reaction = nullif(emoji, '')
   where id = photo and couple_id = my_couple_id() and user_id <> auth.uid();
  if not found then raise exception 'Can''t react to that photo'; end if;
end $$;

create or replace function public.my_widget_token(rotate boolean default false)
returns text language plpgsql security definer set search_path = public as $$
declare t text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if rotate then delete from widget_tokens where user_id = auth.uid(); end if;
  insert into widget_tokens (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select token into t from widget_tokens where user_id = auth.uid();
  return t;
end $$;

-- ---------- Row level security ----------

alter table public.couples            enable row level security;
alter table public.profiles           enable row level security;
alter table public.lockit_prompts     enable row level security;
alter table public.lockit_photos      enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.widget_tokens      enable row level security;

drop policy if exists "see my couple" on public.couples;
create policy "see my couple" on public.couples for select to authenticated
  using (id = public.my_couple_id());

drop policy if exists "update my couple" on public.couples;
create policy "update my couple" on public.couples for update to authenticated
  using (id = public.my_couple_id()) with check (id = public.my_couple_id());

drop policy if exists "see me and my partner" on public.profiles;
create policy "see me and my partner" on public.profiles for select to authenticated
  using (id = auth.uid() or (couple_id is not null and couple_id = public.my_couple_id()));

drop policy if exists "edit me" on public.profiles;
create policy "edit me" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Only past LockIt times are visible, so nobody can peek at when the next one is.
drop policy if exists "see past prompts" on public.lockit_prompts;
create policy "see past prompts" on public.lockit_prompts for select to authenticated
  using (couple_id = public.my_couple_id() and fires_at <= now());

drop policy if exists "see our photos" on public.lockit_photos;
create policy "see our photos" on public.lockit_photos for select to authenticated
  using (couple_id = public.my_couple_id());

drop policy if exists "post my photos" on public.lockit_photos;
create policy "post my photos" on public.lockit_photos for insert to authenticated
  with check (user_id = auth.uid() and couple_id = public.my_couple_id());

drop policy if exists "delete my photos" on public.lockit_photos;
create policy "delete my photos" on public.lockit_photos for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "my push subscriptions" on public.push_subscriptions;
create policy "my push subscriptions" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- widget_tokens: no policies on purpose — only reachable through my_widget_token().

-- Column-level limits: people can rename themselves / update their timezone, but can't move couples.
revoke update on public.profiles from authenticated, anon;
grant  update (display_name, tz, remind_turns, evening_summary) on public.profiles to authenticated;
revoke update on public.couples from authenticated, anon;
grant  update (window_start, window_end, response_minutes, tz) on public.couples to authenticated;
revoke update on public.lockit_photos from authenticated, anon;

-- ---------- Access grants ----------
-- Newer Supabase projects don't give these roles access to new tables automatically,
-- so spell it out. Row level security (above) still decides which rows each person sees.

grant usage on schema public to authenticated, service_role;

grant all on all tables in schema public to service_role;
grant execute on all functions in schema public to service_role;

grant select on public.couples, public.profiles, public.lockit_prompts to authenticated;
grant select, insert, delete on public.lockit_photos to authenticated;
grant select, insert, update, delete on public.push_subscriptions to authenticated;

grant execute on function public.my_couple_id()               to authenticated;
grant execute on function public.create_couple(text)          to authenticated;
grant execute on function public.join_couple(text)            to authenticated;
grant execute on function public.react_to_photo(uuid, text)   to authenticated;
grant execute on function public.my_widget_token(boolean)     to authenticated;

-- ---------- Photo storage ----------

insert into storage.buckets (id, name, public)
values ('lockit', 'lockit', false)
on conflict (id) do nothing;

-- Paths look like  <couple_id>/<user_id>/<photo>.jpg
drop policy if exists "lockit read" on storage.objects;
create policy "lockit read" on storage.objects for select to authenticated
  using (bucket_id = 'lockit' and (storage.foldername(name))[1] = public.my_couple_id()::text);

drop policy if exists "lockit upload" on storage.objects;
create policy "lockit upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'lockit'
              and (storage.foldername(name))[1] = public.my_couple_id()::text
              and (storage.foldername(name))[2] = auth.uid()::text);

drop policy if exists "lockit delete" on storage.objects;
create policy "lockit delete" on storage.objects for delete to authenticated
  using (bucket_id = 'lockit' and (storage.foldername(name))[2] = auth.uid()::text);

-- ---------- Live updates ----------

do $$ begin
  alter publication supabase_realtime add table public.lockit_photos;
exception when duplicate_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.profiles;
exception when duplicate_object then null; end $$;
