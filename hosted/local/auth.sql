-- What the hosted project has and Servie's SQL reads, for a local stack only. The image brings the
-- schema auth and its users; the Auth server, which is not started here, would add the rest.
alter table auth.users add column if not exists banned_until timestamptz;

create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  provider_id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  identity_data jsonb not null,
  provider text not null,
  last_sign_in_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (provider_id, provider)
);
create index if not exists identities_user_id_idx on auth.identities (user_id);

create table if not exists auth.sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  not_after timestamptz
);
grant all on auth.identities, auth.sessions to postgres;

-- For the stand-in's own refresh tokens.
create table if not exists auth.stand_in_refresh (
  token text primary key,
  session_id uuid not null references auth.sessions (id) on delete cascade,
  revoked boolean not null default false
);

-- A stand-in for the other application of the project, so that a test can show that servie_api
-- reaches none of it. Its rights are given as that application gives them.
create schema if not exists app;
create table if not exists app.people (id int primary key, email text);
insert into app.people values (1, 'someone@example.com') on conflict do nothing;
create schema if not exists api;
create or replace function api.session() returns text language sql security definer set search_path = ''
  as $$ select email from app.people limit 1 $$;
revoke all on function api.session() from public;
grant usage on schema api to anon, authenticated;
grant execute on function api.session() to authenticated;
alter schema app owner to postgres;
alter schema api owner to postgres;
alter table app.people owner to postgres;
