-- Tabel
create table couples (id uuid primary key default gen_random_uuid(), invite_code text unique not null, created_at timestamptz default now());
create table profiles (id uuid primary key references auth.users on delete cascade, name text not null, couple_id uuid references couples, last_seen timestamptz);
create table messages (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references couples,
  sender_id uuid not null references profiles,
  body text, image_path text, reply_to uuid references messages,
  deleted boolean not null default false, read_at timestamptz,
  created_at timestamptz not null default now(),
  check (body is not null or image_path is not null or deleted));
create index on messages (couple_id, created_at);

create function my_couple() returns uuid language sql stable security definer set search_path = public
as $$ select couple_id from profiles where id = auth.uid() $$;

-- Profil otomatis saat signup
create function on_signup() returns trigger language plpgsql security definer set search_path = public
as $$ begin insert into profiles (id, name) values (new.id, coalesce(new.raw_user_meta_data->>'name','Aku')); return new; end $$;
create trigger t_signup after insert on auth.users for each row execute function on_signup();

-- Pairing: maksimal 2 akun per couple
create function create_couple() returns text language plpgsql security definer set search_path = public as $$
declare c uuid; code text := upper(substr(md5(random()::text || clock_timestamp()::text), 1, 8));
begin
  if my_couple() is not null then raise exception 'Kamu sudah terhubung'; end if;
  insert into couples (invite_code) values (code) returning id into c;
  update profiles set couple_id = c where id = auth.uid();
  return code;
end $$;

create function join_couple(code text) returns void language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if my_couple() is not null then raise exception 'Kamu sudah terhubung'; end if;
  select id into c from couples where invite_code = upper(trim(code)) for update;
  if c is null then raise exception 'Kode tidak valid'; end if;
  if (select count(*) from profiles where couple_id = c) >= 2 then raise exception 'Ruang ini sudah penuh'; end if;
  update profiles set couple_id = c where id = auth.uid();
end $$;

create function mark_read() returns void language sql security definer set search_path = public
as $$ update messages set read_at = now() where couple_id = my_couple() and sender_id <> auth.uid() and read_at is null $$;

create function delete_message(mid uuid) returns void language sql security definer set search_path = public
as $$ update messages set deleted = true, body = null, image_path = null where id = mid and sender_id = auth.uid() $$;

-- RLS
alter table couples enable row level security;
alter table profiles enable row level security;
alter table messages enable row level security;
create policy c_sel on couples for select using (id = my_couple());
create policy p_sel on profiles for select using (id = auth.uid() or couple_id = my_couple());
create policy p_upd on profiles for update using (id = auth.uid());
revoke update on profiles from authenticated, anon;
grant update (name, last_seen) on profiles to authenticated;
create policy m_sel on messages for select using (couple_id = my_couple());
create policy m_ins on messages for insert with check (couple_id = my_couple() and sender_id = auth.uid());
-- tidak ada policy update/delete di messages: hanya lewat mark_read() / delete_message()

-- Storage privat, folder per couple
insert into storage.buckets (id, name, public) values ('photos', 'photos', false) on conflict do nothing;
create policy ph_sel on storage.objects for select using (bucket_id = 'photos' and (storage.foldername(name))[1] = my_couple()::text);
create policy ph_ins on storage.objects for insert with check (bucket_id = 'photos' and (storage.foldername(name))[1] = my_couple()::text);

-- Realtime
alter publication supabase_realtime add table messages, profiles;
