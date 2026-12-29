-- Servie, migration 0004: who is calling, and entering an organisation.
--
-- The function verifies the signature of the caller's token and passes on two of its claims, the
-- account and the session. Everything else is looked up here. As in the application that shares this
-- database, the only word taken for an address is Google's, in auth.identities: the person can write
-- user_metadata, and the token's e-mail claim is not Google's either.
--
-- These functions run with the rights of the owner of the schema, so that servie_api itself has none
-- on auth. A refusal is an exception with the SQLSTATE SVnnn, where nnn is the answer's status; the
-- function sends the message as it is.

create type servie.google_account as (
  sub text,
  email text,          -- null where Google has not verified it
  name text,
  signed_in_at timestamptz
);

create function servie.google_account(p_account uuid, p_session uuid) returns servie.google_account
language plpgsql stable
set search_path = ''
as $$
declare
  v_result servie.google_account;
  v_count integer;
  v_provider text;
  v_identity jsonb;
begin
  -- A token of a session that was signed out still verifies until it expires: the row is what counts.
  select s.created_at into v_result.signed_in_at
  from auth.sessions s join auth.users u on u.id = s.user_id
  where s.id = p_session and s.user_id = p_account
    and (s.not_after is null or s.not_after > now())
    and (u.banned_until is null or u.banned_until < now());
  if not found then
    raise exception using errcode = 'SV401', message = 'Invalid or expired token';
  end if;

  -- Exactly one identity, and it is Google's.
  select count(*), min(i.provider), min(i.provider_id), (array_agg(i.identity_data))[1]
  into v_count, v_provider, v_result.sub, v_identity
  from auth.identities i where i.user_id = p_account;
  if v_count <> 1 or v_provider <> 'google' or coalesce(v_result.sub, '') = '' then
    raise exception using errcode = 'SV401', message = 'Sign in with Google to continue';
  end if;

  if v_identity ->> 'email_verified' = 'true' then
    v_result.email := nullif(lower(btrim(v_identity ->> 'email')), '');
  end if;
  v_result.name := left(btrim(coalesce(v_identity ->> 'name', '')), 120);
  return v_result;
end
$$;

-- The value of a setting that is stored, else null.
create function servie.stored_setting(p_org uuid, p_key text) returns jsonb
language sql stable
set search_path = ''
as $$
  select s.value::jsonb from servie.app_settings s where s.org_id = p_org and s.key = p_key
$$;

create function servie.refuse_while_paused() returns void
language plpgsql stable
set search_path = ''
as $$
declare
  v_until timestamptz;
begin
  select p.paused_until into v_until from servie.platform p where p.paused_until > now();
  if found then
    raise exception using errcode = 'SV503',
      message = 'Servie is paused until ' || to_char(v_until at time zone 'UTC', 'FMDD FMMonth YYYY');
  end if;
end
$$;

create function servie.enter(p_account uuid, p_session uuid, p_address text) returns servie.users
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_google servie.google_account := servie.google_account(p_account, p_session);
  v_org uuid;
  v_suspended timestamptz;
  v_user servie.users;
  v_count integer;
begin
  -- Sets the organisation of this transaction, from the caller's membership and never from what they
  -- send: the address only says which of their organisations they mean.
  if p_address is null then
    select count(*), min(m.org_id::text)::uuid into v_count, v_org
    from servie.memberships m where m.google_sub = v_google.sub;
    if v_count <> 1 then
      raise exception using errcode = 'SV400', message = 'Say which organisation this is for';
    end if;
  else
    select a.org_id into v_org from servie.addresses a where a.address = p_address;
  end if;

  select u.* into v_user
  from servie.memberships m join servie.users u on u.org_id = m.org_id and u.id = m.user_id
  where m.org_id = v_org and m.google_sub = v_google.sub;

  if not found and v_google.email is not null then
    -- The first sign-in of somebody an administrator added by this address.
    select u.* into v_user from servie.users u
    where u.org_id = v_org and u.email = v_google.email
      and not exists (select 1 from servie.memberships m where m.org_id = u.org_id and m.user_id = u.id);
    if v_user.status = 'active' then
      insert into servie.memberships (org_id, user_id, google_sub) values (v_org, v_user.id, v_google.sub)
      on conflict do nothing;  -- two requests of one page: the other one did it
    end if;
  end if;
  if v_user.id is null then
    -- the same words whether or not there is such an organisation
    raise exception using errcode = 'SV403', message = 'This account is not in that organisation';
  end if;

  if v_user.status <> 'active' then
    raise exception using errcode = 'SV401', message = 'Account not active';
  end if;
  select o.suspended_at into v_suspended from servie.organisations o where o.id = v_org;
  if v_suspended is not null then
    raise exception using errcode = 'SV403', message = 'This organisation is suspended';
  end if;
  if v_google.signed_in_at < now()
    - make_interval(hours => coalesce((servie.stored_setting(v_org, 'session_hours'))::integer, 12)) then
    raise exception using errcode = 'SV401', message = 'Invalid or expired token';
  end if;
  perform servie.refuse_while_paused();

  perform set_config('servie.org_id', v_org::text, true);
  return v_user;
end
$$;

create function servie.enter_public(p_address text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid;
begin
  -- For the few pages that need no sign-in: the request form, and an organisation's name and logo.
  select a.org_id into v_org
  from servie.addresses a join servie.organisations o on o.id = a.org_id
  where a.address = p_address and o.suspended_at is null;
  if v_org is null then
    raise exception using errcode = 'SV404', message = 'There is no such organisation';
  end if;
  perform servie.refuse_while_paused();
  perform set_config('servie.org_id', v_org::text, true);
  return v_org;
end
$$;

create function servie.my_organisations(p_account uuid, p_session uuid)
returns table (address text, name text, joined boolean)
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_google servie.google_account := servie.google_account(p_account, p_session);
begin
  -- Those the account is in, and those that added its address and wait for its first visit.
  return query
  select a.address, coalesce(servie.stored_setting(o.id, 'org_name') #>> '{}', a.address), x.joined
  from (
    select m.org_id, true as joined
    from servie.memberships m join servie.users u on u.org_id = m.org_id and u.id = m.user_id
    where m.google_sub = v_google.sub and u.status = 'active'
    union all
    select u.org_id, false from servie.users u
    where u.email = v_google.email and u.status = 'active'
      and not exists (select 1 from servie.memberships m
                      where m.org_id = u.org_id and (m.user_id = u.id or m.google_sub = v_google.sub))
  ) x
  join servie.organisations o on o.id = x.org_id and o.suspended_at is null
  join servie.addresses a on a.org_id = o.id
  order by 2, 1;
end
$$;

create function servie.end_membership(p_user_id integer) returns void
language sql
security definer
set search_path = ''
as $$
  -- In the organisation of this transaction only.
  delete from servie.memberships m where m.org_id = servie.current_org() and m.user_id = p_user_id
$$;
