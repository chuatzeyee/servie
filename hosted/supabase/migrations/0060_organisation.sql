-- Servie, migration 0060: what administrators do to the organisation as a whole: its record, deleting
-- it, who of it has signed in, and the sample data's rows.

-- Deleting a person, and what a removal of the sample data leaves, ask for the changes by one person.
create index audit_logs_actor_idx on servie.audit_logs (org_id, actor_id);

create function servie.joined_people() returns setof integer
language sql stable
security definer
set search_path = ''
as $$
  -- The people of this organisation who have signed in at least once.
  select m.user_id from servie.memberships m where m.org_id = servie.current_org()
$$;

create function servie.organisation_record() returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  -- What was said at registration, for the organisation's own export. Not who registered it: that is
  -- Google's number for an account.
  select jsonb_build_object(
    'address', a.address, 'registered_at', o.created_at, 'terms_version', o.terms_version, 'dpa_version', o.dpa_version,
    'accepted_at', o.accepted_at, 'officer_name', o.officer_name, 'officer_email', o.officer_email, 'officer_phone', o.officer_phone)
  from servie.organisations o left join servie.addresses a on a.org_id = o.id
  where o.id = servie.current_org()
$$;

create function servie.delete_this_organisation(p_account uuid, p_session uuid) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_google servie.google_account := servie.google_account(p_account, p_session);
begin
  -- The one of this transaction, and only for somebody who is in it. The function has checked that they
  -- manage it and that they typed its name. Its address stays taken: servie.addresses keeps the row.
  perform 1 from servie.memberships m join servie.users u on u.org_id = m.org_id and u.id = m.user_id
  where m.org_id = servie.current_org() and m.google_sub = v_google.sub and u.status = 'active';
  if not found then
    raise exception using errcode = 'SV403', message = 'This account is not in that organisation';
  end if;
  perform servie.delete_organisation(servie.current_org());
end
$$;

-- As in 0006, but the day's count is of the addresses taken: an organisation that was deleted since
-- still counts, so that nobody can register and delete until every good address is held.
create or replace function servie.registration_refusal(p_google servie.google_account) returns text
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
    or (select count(*) from servie.addresses a where a.taken_at > now() - interval '1 day')
      >= v_platform.organisations_per_day then
    return 'Servie is taking no new organisations at the moment';
  end if;
  return null;
end
$$;

-- ---------- the sample data ----------

create function servie.forget_sample_row() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Numbers are never given out twice, but the keys of these two tables are made from names: one that is
  -- added again after a sample one was deleted is the organisation's own.
  delete from servie.sample_rows s where s.org_id = old.org_id and s.table_name = tg_table_name and s.row_key = old.key;
  return null;
end
$$;
create trigger forget_sample_row after delete on servie.sites for each row execute function servie.forget_sample_row();
create trigger forget_sample_row after delete on servie.networks for each row execute function servie.forget_sample_row();

revoke all on function
  servie.joined_people(), servie.organisation_record(), servie.delete_this_organisation(uuid, uuid), servie.forget_sample_row()
from public;
grant execute on function
  servie.joined_people(), servie.organisation_record(), servie.delete_this_organisation(uuid, uuid)
to servie_api;
