begin;

create table if not exists public.taskey_team_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 100),
  owner_id uuid not null references auth.users(id) on delete cascade,
  invite_code_hash text not null unique check (invite_code_hash ~ '^[0-9a-f]{64}$'),
  key_salt text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.taskey_team_members (
  workspace_id uuid not null references public.taskey_team_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'member')),
  email text not null default '',
  joined_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);

alter table public.taskey_team_members
  drop constraint if exists taskey_team_members_role_check;
alter table public.taskey_team_members
  add constraint taskey_team_members_role_check check (role in ('owner', 'admin', 'member'));

create unique index if not exists taskey_team_one_owner_per_workspace
  on public.taskey_team_members (workspace_id)
  where role = 'owner';

create table if not exists public.taskey_team_vault (
  workspace_id uuid primary key references public.taskey_team_workspaces(id) on delete cascade,
  iv text not null,
  ciphertext text not null,
  version integer not null check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id)
);

alter table public.taskey_team_workspaces enable row level security;
alter table public.taskey_team_members enable row level security;
alter table public.taskey_team_vault enable row level security;

grant select on public.taskey_team_workspaces, public.taskey_team_members, public.taskey_team_vault to authenticated;

create or replace function public.taskey_team_schema_version()
returns integer
language sql
immutable
as $$
  select 3;
$$;

create or replace function public.taskey_is_team_member(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.taskey_team_members
    where workspace_id = p_workspace_id
      and user_id = auth.uid()
  );
$$;

create or replace function public.taskey_is_team_owner(p_workspace_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select exists (
    select 1
    from public.taskey_team_members
    where workspace_id = p_workspace_id
      and user_id = auth.uid()
      and role = 'owner'
  );
$$;

drop policy if exists "Taskey team members can view workspaces" on public.taskey_team_workspaces;
create policy "Taskey team members can view workspaces"
  on public.taskey_team_workspaces for select to authenticated
  using (public.taskey_is_team_member(id));

drop policy if exists "Taskey team members can view memberships" on public.taskey_team_members;
create policy "Taskey team members can view memberships"
  on public.taskey_team_members for select to authenticated
  using (public.taskey_is_team_member(workspace_id));

drop policy if exists "Taskey team members can read encrypted workspace data" on public.taskey_team_vault;
create policy "Taskey team members can read encrypted workspace data"
  on public.taskey_team_vault for select to authenticated
  using (public.taskey_is_team_member(workspace_id));

create or replace function public.taskey_create_team_workspace(
  p_name text,
  p_invite_code_hash text,
  p_key_salt text,
  p_iv text,
  p_ciphertext text
)
returns uuid
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  new_workspace_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in before creating a team workspace.';
  end if;
  if p_name is null or char_length(trim(p_name)) not between 1 and 100
    or p_invite_code_hash is null or p_invite_code_hash !~ '^[0-9a-f]{64}$'
    or p_key_salt is null or char_length(p_key_salt) not between 20 and 64
    or p_iv is null or p_iv !~ '^[A-Za-z0-9+/]{16}$'
    or p_ciphertext is null or char_length(p_ciphertext) not between 32 and 20000000
    or p_ciphertext !~ '^[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'Invalid workspace setup values.';
  end if;

  insert into public.taskey_team_workspaces (name, owner_id, invite_code_hash, key_salt)
  values (trim(p_name), auth.uid(), p_invite_code_hash, p_key_salt)
  returning id into new_workspace_id;

  insert into public.taskey_team_members (workspace_id, user_id, role, email)
  select new_workspace_id, auth_user.id, 'owner', coalesce(auth_user.email, '')
  from auth.users as auth_user
  where auth_user.id = auth.uid();

  insert into public.taskey_team_vault (workspace_id, iv, ciphertext, version, updated_by)
  values (new_workspace_id, p_iv, p_ciphertext, 1, auth.uid());

  return new_workspace_id;
end;
$$;

create or replace function public.taskey_join_team_workspace(p_invite_code_hash text)
returns table (id uuid, name text, key_salt text)
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  found_workspace public.taskey_team_workspaces%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Sign in before joining a team workspace.';
  end if;
  if p_invite_code_hash is null or p_invite_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Enter a valid invitation code.';
  end if;

  select * into found_workspace
  from public.taskey_team_workspaces
  where invite_code_hash = p_invite_code_hash;

  if not found then
    raise exception 'Invitation code is invalid or has expired.';
  end if;

  insert into public.taskey_team_members (workspace_id, user_id, role, email)
  select found_workspace.id, auth_user.id, 'member', coalesce(auth_user.email, '')
  from auth.users as auth_user
  where auth_user.id = auth.uid()
  on conflict (workspace_id, user_id) do update
    set email = excluded.email;

  return query select found_workspace.id, found_workspace.name, found_workspace.key_salt;
end;
$$;

create or replace function public.taskey_save_team_vault(
  p_workspace_id uuid,
  p_expected_version integer,
  p_iv text,
  p_ciphertext text
)
returns integer
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  current_version integer;
begin
  if auth.uid() is null or not public.taskey_is_team_member(p_workspace_id) then
    raise exception 'Workspace membership required.';
  end if;
  if p_expected_version is null or p_expected_version < 1
    or p_iv is null or p_iv !~ '^[A-Za-z0-9+/]{16}$'
    or p_ciphertext is null or char_length(p_ciphertext) not between 32 and 20000000
    or p_ciphertext !~ '^[A-Za-z0-9+/]+={0,2}$' then
    raise exception 'Invalid encrypted workspace data.';
  end if;

  select version into current_version
  from public.taskey_team_vault
  where workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'Encrypted workspace data is missing.';
  end if;
  if current_version <> p_expected_version then
    raise exception 'TEAM_VERSION_CONFLICT';
  end if;

  update public.taskey_team_vault
  set iv = p_iv,
      ciphertext = p_ciphertext,
      version = current_version + 1,
      updated_at = now(),
      updated_by = auth.uid()
  where workspace_id = p_workspace_id;

  return current_version + 1;
end;
$$;

create or replace function public.taskey_rotate_team_invite(
  p_workspace_id uuid,
  p_invite_code_hash text
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if auth.uid() is null or not public.taskey_is_team_owner(p_workspace_id) then
    raise exception 'Only the workspace owner can create a new invitation.';
  end if;
  if p_invite_code_hash is null or p_invite_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation code.';
  end if;

  update public.taskey_team_workspaces
  set invite_code_hash = p_invite_code_hash
  where id = p_workspace_id;
end;
$$;

create or replace function public.taskey_set_team_member_role(
  p_workspace_id uuid,
  p_user_id uuid,
  p_role text
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  affected_rows integer;
begin
  if auth.uid() is null or not public.taskey_is_team_owner(p_workspace_id) then
    raise exception 'Only the workspace owner can change member roles.';
  end if;
  if p_user_id is null or p_user_id = auth.uid() or p_role is null or p_role not in ('admin', 'member') then
    raise exception 'Choose another team member and a valid role.';
  end if;

  update public.taskey_team_members
  set role = p_role
  where workspace_id = p_workspace_id
    and user_id = p_user_id
    and role <> 'owner';
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then
    raise exception 'That user is not a changeable member of this workspace.';
  end if;
end;
$$;

create or replace function public.taskey_transfer_team_ownership(
  p_workspace_id uuid,
  p_new_owner_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  affected_rows integer;
begin
  if auth.uid() is null or not public.taskey_is_team_owner(p_workspace_id) then
    raise exception 'Only the workspace owner can transfer ownership.';
  end if;
  if p_new_owner_id is null or p_new_owner_id = auth.uid() or not exists (
    select 1
    from public.taskey_team_members
    where workspace_id = p_workspace_id
      and user_id = p_new_owner_id
      and role in ('admin', 'member')
  ) then
    raise exception 'Choose another existing team member as the new owner.';
  end if;

  update public.taskey_team_members
  set role = 'admin'
  where workspace_id = p_workspace_id
    and user_id = auth.uid()
    and role = 'owner';
  get diagnostics affected_rows = row_count;
  if affected_rows <> 1 then
    raise exception 'The current owner membership could not be verified.';
  end if;

  update public.taskey_team_members
  set role = 'owner'
  where workspace_id = p_workspace_id
    and user_id = p_new_owner_id;

  update public.taskey_team_workspaces
  set owner_id = p_new_owner_id
  where id = p_workspace_id;
end;
$$;

revoke all on function public.taskey_team_schema_version() from public;
revoke all on function public.taskey_is_team_member(uuid) from public;
revoke all on function public.taskey_is_team_owner(uuid) from public;
revoke all on function public.taskey_create_team_workspace(text, text, text, text, text) from public;
revoke all on function public.taskey_join_team_workspace(text) from public;
revoke all on function public.taskey_save_team_vault(uuid, integer, text, text) from public;
revoke all on function public.taskey_rotate_team_invite(uuid, text) from public;
revoke all on function public.taskey_set_team_member_role(uuid, uuid, text) from public;
revoke all on function public.taskey_transfer_team_ownership(uuid, uuid) from public;

grant execute on function public.taskey_team_schema_version() to anon, authenticated;
grant execute on function public.taskey_is_team_member(uuid) to authenticated;
grant execute on function public.taskey_is_team_owner(uuid) to authenticated;
grant execute on function public.taskey_create_team_workspace(text, text, text, text, text) to authenticated;
grant execute on function public.taskey_join_team_workspace(text) to authenticated;
grant execute on function public.taskey_save_team_vault(uuid, integer, text, text) to authenticated;
grant execute on function public.taskey_rotate_team_invite(uuid, text) to authenticated;
grant execute on function public.taskey_set_team_member_role(uuid, uuid, text) to authenticated;
grant execute on function public.taskey_transfer_team_ownership(uuid, uuid) to authenticated;

create table if not exists public.taskey_personal_vault (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  version integer not null check (version > 0),
  updated_at timestamptz not null default now()
);

alter table public.taskey_personal_vault enable row level security;
revoke all on table public.taskey_personal_vault from public, anon, authenticated;
grant select on table public.taskey_personal_vault to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'taskey_personal_vault'
      and policyname = 'Taskey users can read their personal vault'
  ) then
    create policy "Taskey users can read their personal vault"
      on public.taskey_personal_vault for select to authenticated
      using (user_id = auth.uid());
  end if;
end;
$$;

create or replace function public.taskey_personal_schema_version()
returns integer
language sql
immutable
as $$
  select 1;
$$;

create or replace function public.taskey_save_personal_vault(
  p_expected_version integer,
  p_data jsonb
)
returns integer
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  current_version integer;
  affected_rows integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in before syncing personal data.';
  end if;
  if p_expected_version is null or p_expected_version < 0
    or p_data is null or jsonb_typeof(p_data) <> 'object'
    or octet_length(p_data::text) > 4000000 then
    raise exception 'Invalid personal data or data exceeds the 4 MB sync limit.';
  end if;

  if p_expected_version = 0 then
    insert into public.taskey_personal_vault (user_id, data, version)
    values (auth.uid(), p_data, 1)
    on conflict (user_id) do nothing;
    get diagnostics affected_rows = row_count;
    if affected_rows = 1 then
      return 1;
    end if;
    raise exception 'PERSONAL_VERSION_CONFLICT';
  end if;

  select version into current_version
  from public.taskey_personal_vault
  where user_id = auth.uid()
  for update;

  if not found or current_version <> p_expected_version then
    raise exception 'PERSONAL_VERSION_CONFLICT';
  end if;

  update public.taskey_personal_vault
  set data = p_data,
      version = current_version + 1,
      updated_at = now()
  where user_id = auth.uid();

  return current_version + 1;
end;
$$;

revoke all on function public.taskey_personal_schema_version() from public;
revoke all on function public.taskey_save_personal_vault(integer, jsonb) from public;
grant execute on function public.taskey_personal_schema_version() to anon, authenticated;
grant execute on function public.taskey_save_personal_vault(integer, jsonb) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'taskey_personal_vault'
    ) then
    alter publication supabase_realtime add table public.taskey_personal_vault;
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (
        select 1 from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = 'taskey_team_vault'
    ) then
    alter publication supabase_realtime add table public.taskey_team_vault;
  end if;
end;
$$;

commit;
