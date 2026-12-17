create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  friend_code text not null unique check (friend_code ~ '^[A-Z]{6}$'),
  created_at timestamptz not null default now()
);

create unique index if not exists profiles_username_ci_unique
  on public.profiles (lower(username));

create table if not exists public.friend_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  check (requester_id <> addressee_id)
);

create unique index if not exists friend_requests_one_pending_per_pair
  on public.friend_requests (
    least(requester_id, addressee_id),
    greatest(requester_id, addressee_id)
  )
  where status = 'pending';

create table if not exists public.friendships (
  user_id uuid not null references public.profiles (id) on delete cascade,
  friend_user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, friend_user_id),
  check (user_id <> friend_user_id)
);

create table if not exists public.user_presence (
  user_id uuid not null references public.profiles (id) on delete cascade,
  session_id uuid not null,
  last_seen timestamptz not null default now(),
  primary key (user_id, session_id)
);

create table if not exists public.game_invites (
  id uuid primary key default gen_random_uuid(),
  from_user_id uuid not null references public.profiles (id) on delete cascade,
  to_user_id uuid not null references public.profiles (id) on delete cascade,
  peer_id text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  check (from_user_id <> to_user_id)
);

create index if not exists friend_requests_addressee_status_idx
  on public.friend_requests (addressee_id, status);
create index if not exists friendships_user_id_idx
  on public.friendships (user_id);
create index if not exists presence_user_last_seen_idx
  on public.user_presence (user_id, last_seen desc);
create index if not exists game_invites_to_user_status_idx
  on public.game_invites (to_user_id, status);

create or replace function public.create_profile_for_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  profile_username text;
  generated_code text;
  inserted_user_id uuid;
begin
  profile_username := btrim(new.raw_user_meta_data ->> 'username');
  if profile_username is null or profile_username !~ '^[A-Za-z0-9_]{3,24}$' then
    raise exception 'El usuario debe tener entre 3 y 24 letras, números o guiones bajos.';
  end if;

  loop
    select string_agg(chr(65 + floor(random() * 26)::integer), '' order by n)
    into generated_code
    from generate_series(1, 6) as letters(n);

    inserted_user_id := null;
    insert into public.profiles (id, username, friend_code)
    values (new.id, profile_username, generated_code)
    on conflict (friend_code) do nothing
    returning id into inserted_user_id;

    exit when inserted_user_id is not null;
  end loop;

  return new;
end;
$$;

drop trigger if exists create_profile_after_signup on auth.users;
create trigger create_profile_after_signup
  after insert on auth.users
  for each row execute function public.create_profile_for_new_user();

alter table public.profiles enable row level security;
alter table public.friend_requests enable row level security;
alter table public.friendships enable row level security;
alter table public.user_presence enable row level security;
alter table public.game_invites enable row level security;

drop policy if exists "Users can read related profiles" on public.profiles;
create policy "Users can read related profiles"
  on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or exists (
      select 1 from public.friendships f
      where f.user_id = auth.uid() and f.friend_user_id = profiles.id
    )
    or exists (
      select 1 from public.friend_requests r
      where r.status = 'pending'
        and (
          (r.requester_id = profiles.id and r.addressee_id = auth.uid())
          or (r.requester_id = auth.uid() and r.addressee_id = profiles.id)
        )
    )
    or exists (
      select 1 from public.game_invites i
      where i.status = 'pending'
        and (
          (i.from_user_id = profiles.id and i.to_user_id = auth.uid())
          or (i.from_user_id = auth.uid() and i.to_user_id = profiles.id)
        )
    )
  );

drop policy if exists "Users can read their friend requests" on public.friend_requests;
create policy "Users can read their friend requests"
  on public.friend_requests for select to authenticated
  using (requester_id = auth.uid() or addressee_id = auth.uid());

drop policy if exists "Users can read their friendships" on public.friendships;
create policy "Users can read their friendships"
  on public.friendships for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users can read own or friends presence" on public.user_presence;
create policy "Users can read own or friends presence"
  on public.user_presence for select to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.friendships f
      where f.user_id = auth.uid() and f.friend_user_id = user_presence.user_id
    )
  );

drop policy if exists "Users can insert own presence" on public.user_presence;
create policy "Users can insert own presence"
  on public.user_presence for insert to authenticated
  with check (user_id = auth.uid());

drop policy if exists "Users can update own presence" on public.user_presence;
create policy "Users can update own presence"
  on public.user_presence for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users can delete own presence" on public.user_presence;
create policy "Users can delete own presence"
  on public.user_presence for delete to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users can read their game invitations" on public.game_invites;
create policy "Users can read their game invitations"
  on public.game_invites for select to authenticated
  using (from_user_id = auth.uid() or to_user_id = auth.uid());

create or replace function public.send_friend_request(friend_code text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_user_id uuid;
  request_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión.';
  end if;

  select id into target_user_id
  from public.profiles
  where profiles.friend_code = upper(btrim(send_friend_request.friend_code));

  if target_user_id is null then
    raise exception 'No existe una cuenta con ese código.';
  end if;
  if target_user_id = auth.uid() then
    raise exception 'No puedes enviarte una solicitud a ti mismo.';
  end if;
  if exists (
    select 1 from public.friendships
    where user_id = auth.uid() and friend_user_id = target_user_id
  ) then
    raise exception 'Ya son amigos.';
  end if;
  if exists (
    select 1 from public.friend_requests r
    where r.status = 'pending'
      and (
        (r.requester_id = auth.uid() and r.addressee_id = target_user_id)
        or (r.requester_id = target_user_id and r.addressee_id = auth.uid())
      )
  ) then
    raise exception 'Ya hay una solicitud pendiente entre estas cuentas.';
  end if;

  insert into public.friend_requests (requester_id, addressee_id)
  values (auth.uid(), target_user_id)
  returning id into request_id;

  return request_id;
end;
$$;

create or replace function public.respond_to_friend_request(request_id uuid, accept_request boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  request_row public.friend_requests%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión.';
  end if;

  select * into request_row
  from public.friend_requests
  where id = request_id
  for update;

  if request_row.id is null or request_row.addressee_id <> auth.uid() or request_row.status <> 'pending' then
    raise exception 'La solicitud no está disponible.';
  end if;

  update public.friend_requests
  set status = case when accept_request then 'accepted' else 'declined' end
  where id = request_id;

  if accept_request then
    insert into public.friendships (user_id, friend_user_id)
    values
      (request_row.requester_id, request_row.addressee_id),
      (request_row.addressee_id, request_row.requester_id)
    on conflict do nothing;
  end if;
end;
$$;

create or replace function public.remove_friend(friend_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or friend_user_id = auth.uid() then
    raise exception 'Acción no permitida.';
  end if;
  delete from public.friendships
  where (user_id = auth.uid() and friendships.friend_user_id = remove_friend.friend_user_id)
     or (user_id = remove_friend.friend_user_id and friendships.friend_user_id = auth.uid());
end;
$$;

create or replace function public.create_game_invite(friend_user_id uuid, peer_id text)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  invite_id uuid;
begin
  if auth.uid() is null
    or friend_user_id = auth.uid()
    or btrim(peer_id) = ''
    or length(peer_id) > 200 then
    raise exception 'No se pudo crear la invitación.';
  end if;
  if not exists (
    select 1 from public.friendships
    where user_id = auth.uid() and friendships.friend_user_id = create_game_invite.friend_user_id
  ) then
    raise exception 'Solo puedes invitar a un amigo.';
  end if;

  insert into public.game_invites (from_user_id, to_user_id, peer_id)
  values (auth.uid(), friend_user_id, btrim(peer_id))
  returning id into invite_id;
  return invite_id;
end;
$$;

create or replace function public.respond_to_game_invite(invite_id uuid, accept_invite boolean)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  invite_row public.game_invites%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión.';
  end if;
  select * into invite_row
  from public.game_invites
  where id = invite_id
  for update;
  if invite_row.id is null or invite_row.to_user_id <> auth.uid() or invite_row.status <> 'pending' then
    raise exception 'La invitación no está disponible.';
  end if;

  update public.game_invites
  set status = case when accept_invite then 'accepted' else 'declined' end
  where id = invite_id;

  if accept_invite then return invite_row.peer_id; end if;
  return null;
end;
$$;

revoke all on function public.create_profile_for_new_user() from public, anon, authenticated;
revoke all on function public.send_friend_request(text) from public, anon;
revoke all on function public.respond_to_friend_request(uuid, boolean) from public, anon;
revoke all on function public.remove_friend(uuid) from public, anon;
revoke all on function public.create_game_invite(uuid, text) from public, anon;
revoke all on function public.respond_to_game_invite(uuid, boolean) from public, anon;
grant execute on function public.send_friend_request(text) to authenticated;
grant execute on function public.respond_to_friend_request(uuid, boolean) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
grant execute on function public.create_game_invite(uuid, text) to authenticated;
grant execute on function public.respond_to_game_invite(uuid, boolean) to authenticated;

grant select on public.profiles, public.friend_requests, public.friendships, public.game_invites to authenticated;
grant select, insert, update, delete on public.user_presence to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'friend_requests'
  ) then
    alter publication supabase_realtime add table public.friend_requests;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'friendships'
  ) then
    alter publication supabase_realtime add table public.friendships;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'user_presence'
  ) then
    alter publication supabase_realtime add table public.user_presence;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'game_invites'
  ) then
    alter publication supabase_realtime add table public.game_invites;
  end if;
end;
$$;
