-- Servie, migration 0006: registering an organisation, deleting one, and who may call what.

create function servie.registration_refusal(p_google servie.google_account) returns text
language plpgsql stable
set search_path = ''
as $$
declare
  v_platform servie.platform;
begin
  -- Why this account may not register an organisation now, or null.
  select p.* into v_platform from servie.platform p;
  if p_google.email is null then
    return 'Google has not verified the address of this account';
  elsif not v_platform.registration_open then
    return 'New organisations are not being taken at the moment';
  elsif v_platform.listed_only
    and not exists (select 1 from servie.registrants r where r.email = p_google.email) then
    return 'Only listed addresses can register an organisation at the moment';
  elsif (select count(*) from servie.organisations o where o.created_by_sub = p_google.sub)
    >= v_platform.organisations_per_account then
    return 'This account has registered as many organisations as it may';
  elsif servie.platform_full()
    or (select count(*) from servie.organisations o where o.created_at > now() - interval '1 day')
      >= v_platform.organisations_per_day then
    return 'Servie is taking no new organisations at the moment';
  end if;
  return null;
end
$$;

create function servie.may_register(p_account uuid, p_session uuid)
returns table (email text, name text, refusal text, terms_version text, dpa_version text)
language sql stable
security definer
set search_path = ''
as $$
  select g.email, g.name, servie.registration_refusal(g), p.terms_version, p.dpa_version
  from servie.google_account(p_account, p_session) g, servie.platform p
$$;

create function servie.address_answer(p_account uuid, p_session uuid, p_address text) returns text
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  -- For signed-in accounts only. Says shape, reserved or taken, and nothing of whoever has it.
  perform servie.google_account(p_account, p_session);
  return servie.address_refusal(p_address);
end
$$;

create function servie.register_organisation(
  p_account uuid, p_session uuid, p_address text, p_name text, p_timezone text,
  p_terms text, p_dpa text, p_officer_name text, p_officer_email text, p_officer_phone text
) returns servie.users
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_google servie.google_account := servie.google_account(p_account, p_session);
  v_platform servie.platform;
  v_refusal text;
  v_org uuid;
  v_user servie.users;
begin
  -- One registration at a time, so that the counts cannot be raced.
  select p.* into v_platform from servie.platform p for update;
  perform servie.refuse_while_paused();
  v_refusal := servie.registration_refusal(v_google);
  if v_refusal is not null then
    raise exception using errcode = 'SV403', message = v_refusal;
  end if;
  if p_terms is distinct from v_platform.terms_version or p_dpa is distinct from v_platform.dpa_version then
    raise exception using errcode = 'SV409', message = 'The terms have changed. Read and accept the current ones';
  end if;
  v_refusal := servie.address_refusal(p_address);
  if v_refusal = 'taken' then
    raise exception using errcode = 'SV409', message = 'That address is taken. Choose another';
  elsif v_refusal is not null then
    raise exception using errcode = 'SV422', message = 'That address cannot be used. Choose another';
  end if;

  insert into servie.organisations
    (created_by_sub, terms_version, dpa_version, officer_name, officer_email, officer_phone)
  values (v_google.sub, p_terms, p_dpa, p_officer_name, p_officer_email, p_officer_phone)
  returning id into v_org;
  insert into servie.addresses (address, org_id) values (p_address, v_org);

  perform set_config('servie.org_id', v_org::text, true);
  perform servie.seed_organisation();
  insert into servie.app_settings (key, value) values
    ('org_name', to_jsonb(p_name)::text), ('timezone', to_jsonb(p_timezone)::text);

  insert into servie.users (email, full_name, role, status, profile_id)
  select v_google.email, coalesce(nullif(v_google.name, ''), split_part(v_google.email, '@', 1)),
         'admin', 'active', p.id
  from servie.access_profiles p where p.org_id = v_org and p.name = 'Head'
  returning * into strict v_user;
  insert into servie.memberships (org_id, user_id, google_sub) values (v_org, v_user.id, v_google.sub);
  return v_user;
end
$$;

create function servie.people_left() returns integer
language sql stable
security definer
set search_path = ''
as $$
  select p.people_per_organisation
    - (select count(*) from servie.users u where u.org_id = servie.current_org())::integer
  from servie.platform p
$$;

-- For the operator only: no grant. Everything of the organisation goes with its row; its address stays
-- taken, and its calls stay counted.
create function servie.delete_organisation(p_org uuid) returns void
language plpgsql
set search_path = ''
as $$
begin
  set constraints all deferred;
  delete from servie.organisations o where o.id = p_org;
  set constraints all immediate;
end
$$;

-- ---------- who may call what ----------

revoke all on all functions in schema servie from public;
grant execute on function
  servie.current_org(),
  servie.enter(uuid, uuid, text),
  servie.enter_public(text),
  servie.my_organisations(uuid, uuid),
  servie.may_register(uuid, uuid),
  servie.address_answer(uuid, uuid, text),
  servie.register_organisation(uuid, uuid, text, text, text, text, text, text, text, text),
  servie.end_membership(integer),
  servie.people_left(),
  servie.count_call()
to servie_api;
