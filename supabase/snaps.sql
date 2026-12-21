-- ============================================================
--  Daily Snap: the same photo theme for both of you each day.
--  Run once in Supabase → SQL Editor (after schema.sql). Safe to run again.
--
--  You can't see their photo for today (not even the file) until you've
--  posted yours. Past days are always visible.
-- ============================================================

create table if not exists public.snaps (
  id           uuid primary key default gen_random_uuid(),
  couple_id    uuid not null references public.couples(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  snap_date    date not null,
  theme        text not null check (char_length(theme) between 1 and 80),
  storage_path text not null,
  caption      text check (char_length(caption) <= 200),
  reaction     text check (char_length(reaction) <= 8),
  created_at   timestamptz not null default now(),
  constraint snaps_couple_user_date_key unique (couple_id, user_id, snap_date)
);
create index if not exists snaps_couple on public.snaps (couple_id, snap_date desc);

-- "Today" in the couple's home time zone.
create or replace function public.couple_today()
returns date language sql stable security definer set search_path = public as $$
  select (now() at time zone coalesce((select tz from couples where id = public.my_couple_id()), 'UTC'))::date
$$;

create or replace function public.snap_i_posted(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from snaps where user_id = auth.uid() and couple_id = public.my_couple_id() and snap_date = d)
$$;

-- Has my person done a given day? (Lets you know they're waiting, without showing the photo.)
create or replace function public.snap_partner_done(d date)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from snaps where couple_id = public.my_couple_id() and user_id <> auth.uid() and snap_date = d)
$$;

create or replace function public.snap_file_visible(p text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from snaps s where s.storage_path = p and s.couple_id = public.my_couple_id()
                 and (s.user_id = auth.uid() or s.snap_date < public.couple_today() or public.snap_i_posted(s.snap_date)))
$$;

-- New snaps are always for today, and start with no reaction.
create or replace function public.snap_stamp()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.snap_date := public.couple_today();
  new.created_at := now();
  new.reaction := null;
  if new.storage_path not like 'snaps/' || new.couple_id || '/' || new.user_id || '/%' then
    raise exception 'Bad photo path';
  end if;
  return new;
end $$;
drop trigger if exists snap_stamp on public.snaps;
create trigger snap_stamp before insert on public.snaps for each row execute function public.snap_stamp();

create or replace function public.snap_react(s uuid, e text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update snaps set reaction = nullif(left(coalesce(e, ''), 8), '')
   where id = s and couple_id = public.my_couple_id() and user_id <> auth.uid()
     and (snap_date < public.couple_today() or public.snap_i_posted(snap_date));
  if not found then raise exception 'You can''t react to that one'; end if;
end $$;

alter table public.snaps enable row level security;

drop policy if exists "see snaps fairly" on public.snaps;
create policy "see snaps fairly" on public.snaps for select to authenticated
  using (couple_id = public.my_couple_id()
         and (user_id = auth.uid() or snap_date < public.couple_today() or public.snap_i_posted(snap_date)));

drop policy if exists "post a snap" on public.snaps;
create policy "post a snap" on public.snaps for insert to authenticated
  with check (user_id = auth.uid() and couple_id = public.my_couple_id());

drop policy if exists "delete my snap" on public.snaps;
create policy "delete my snap" on public.snaps for delete to authenticated
  using (user_id = auth.uid());

grant select, insert, delete on public.snaps to authenticated;
grant all on public.snaps to service_role;
grant execute on function public.couple_today(), public.snap_i_posted(date), public.snap_partner_done(date),
  public.snap_file_visible(text), public.snap_react(uuid, text) to authenticated;

-- ---------- the photo files: snaps/<couple>/<person>/<file> ----------
drop policy if exists "snaps upload" on storage.objects;
create policy "snaps upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'lockit' and (storage.foldername(name))[1] = 'snaps'
              and (storage.foldername(name))[2] = public.my_couple_id()::text
              and (storage.foldername(name))[3] = auth.uid()::text);

drop policy if exists "snaps read" on storage.objects;
create policy "snaps read" on storage.objects for select to authenticated
  using (bucket_id = 'lockit' and (storage.foldername(name))[1] = 'snaps'
         and (storage.foldername(name))[2] = public.my_couple_id()::text
         and ((storage.foldername(name))[3] = auth.uid()::text or public.snap_file_visible(name)));

drop policy if exists "snaps delete" on storage.objects;
create policy "snaps delete" on storage.objects for delete to authenticated
  using (bucket_id = 'lockit' and (storage.foldername(name))[1] = 'snaps'
         and (storage.foldername(name))[3] = auth.uid()::text);
