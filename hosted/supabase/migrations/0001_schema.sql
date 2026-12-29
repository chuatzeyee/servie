-- Servie, migration 0001: the schema, the function's role and the organisations.
--
-- Servie shares a database with another application. Its migrations create and alter objects in the
-- schema servie and the role servie_api, and nothing else; hosted/tools/migrate.py refuses one that
-- changes anything outside. The schema itself and its history table are made there.
--
-- The role has no password here: whoever installs it sets one (hosted/README.md).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'servie_api') then
    create role servie_api login noinherit nocreatedb nocreaterole noreplication;
  end if;
end
$$;

-- The pooler's own limit is 15 connections for each user; this holds without the pooler too, so that
-- Servie can never use up the connections that the other application needs.
alter role servie_api connection limit 20;
alter role servie_api set search_path = servie;
alter role servie_api set timezone = 'UTC';
alter role servie_api set statement_timeout = '15s';
alter role servie_api set lock_timeout = '10s';
alter role servie_api set idle_in_transaction_session_timeout = '30s';

revoke all on schema servie from public;
grant usage on schema servie to servie_api;

create function servie.current_org() returns uuid
language sql stable parallel safe
set search_path = ''
as $$
  -- The organisation of this request, set for one transaction by servie.enter or
  -- servie.enter_public. Null where nobody set it: then no row is visible and none can be written.
  select nullif(current_setting('servie.org_id', true), '')::uuid
$$;

create table servie.organisations (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  suspended_at timestamptz,
  -- who registered it, for the limit on how many one account may
  created_by_sub text not null,
  -- the declaration made at registration
  terms_version text not null,
  dpa_version text not null,
  accepted_at timestamptz not null default now(),
  officer_name text not null,
  officer_email text not null,
  officer_phone text not null default ''
);
create index organisations_created_by_idx on servie.organisations (created_by_sub);

comment on table servie.organisations is
  'One row for each organisation. Its name is the setting org_name (servie.app_settings), its address is in servie.addresses.';

-- No policy and no grant: the function reaches this table through servie's own functions only.
alter table servie.organisations enable row level security;
alter table servie.organisations force row level security;
