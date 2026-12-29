-- Servie, migration 0070: what an organisation and the whole service may use in a month and keep.
--
-- The database, the calls and the bytes sent are those of a free project that another application needs
-- too. hosted/README.md, "Limits", says why each figure is what it is. All of them are columns here, so
-- that the operator can change one without a release.

alter table servie.platform
  -- What the function answers, in all. Supabase very likely counts it twice: once from the pooler to the
  -- function and once from the function to the browser. So 1,200 MB here is about half of the 5 GB.
  add column answered_mb_per_month integer not null default 1200,
  -- Five organisations, and a fifth of everything for each: none can use up what another was promised.
  add column organisations integer not null default 5,
  add column org_calls_per_month integer not null default 60000,
  add column org_answered_mb_per_month integer not null default 180,  -- exports apart
  add column org_exported_mb_per_month integer not null default 60,
  add column org_stored_mb integer not null default 40,
  add column org_assets integer not null default 5000,
  alter column tickets_per_organisation set default 20000,
  alter column people_per_organisation set default 50;
update servie.platform set tickets_per_organisation = default, people_per_organisation = default;

alter table servie.organisations
  add column paused_until timestamptz,
  add column stored_bytes bigint not null default 0,
  add column measured_at timestamptz;

alter table servie.usage_days
  add column answered bigint not null default 0,  -- bytes, those of exports too
  add column exported bigint not null default 0;

comment on column servie.usage_days.org_id is
  'The organisation, or zeros for calls that belong to none: refused ones, and those of an account before it enters one.';

-- ---------- counting ----------

drop function servie.count_call();
create function servie.count_call(
  p_answered bigint default 0, p_exported boolean default false, p_calls integer default 1,
  p_refused integer default 0, p_wrote boolean default false
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  c_none constant uuid := '00000000-0000-0000-0000-000000000000';
  v_org uuid := coalesce(servie.current_org(), c_none);
  v_month date := date_trunc('month', now() at time zone 'UTC')::date;
  v_next timestamptz := (v_month + interval '1 month') at time zone 'UTC';
  v_platform servie.platform;
  v_all record;
  v_due boolean;
begin
  -- The last statement of a request, so that its rows are locked for no longer than the commit, and one
  -- of four rows by chance. Two rows are taken in the order of their keys, so that no two requests hold
  -- what the other needs. p_refused are those that the worker turned away since it last came here.
  insert into servie.usage_days as u (day, org_id, shard, calls, answered, exported)
  select (now() at time zone 'UTC')::date, x.org, floor(random() * 4), sum(x.calls), sum(x.answered), sum(x.exported)
  from (values
    (c_none, p_refused, p_refused * 200::bigint, 0::bigint),
    (v_org, p_calls, p_answered, case when p_exported then p_answered else 0 end)
  ) x (org, calls, answered, exported)
  group by x.org having sum(x.calls) > 0 or sum(x.answered) > 0
  order by x.org
  on conflict (day, org_id, shard) do update
  set calls = u.calls + excluded.calls, answered = u.answered + excluded.answered, exported = u.exported + excluded.exported;

  -- Adding up the month reads some rows for each organisation, so not every call does it: one in fifty,
  -- and more often the more it sent, always from 1 MB. A ceiling is passed by about that much.
  if random() < greatest(0.02 * greatest(p_calls, p_refused), p_answered / 1048576.0) then
    select p.* into v_platform from servie.platform p;
    select coalesce(sum(u.calls), 0) as calls, coalesce(sum(u.answered), 0) as answered,
      coalesce(sum(u.calls) filter (where u.org_id = v_org), 0) as org_calls,
      coalesce(sum(u.answered - u.exported) filter (where u.org_id = v_org), 0) as org_answered
    into v_all from servie.usage_days u where u.day >= v_month;
    if v_all.calls >= v_platform.calls_per_month or v_all.answered >= v_platform.answered_mb_per_month * 1048576::bigint then
      update servie.platform p set paused_until = v_next where p.paused_until is null or p.paused_until < v_next;
    end if;
    if v_all.org_calls >= v_platform.org_calls_per_month
      or v_all.org_answered >= v_platform.org_answered_mb_per_month * 1048576::bigint then
      update servie.organisations o set paused_until = v_next
      where o.id = v_org and (o.paused_until is null or o.paused_until < v_next);
    end if;
    if random() < 0.02 then
      delete from servie.usage_days u where u.day < v_month - interval '2 months';
    end if;
  end if;

  -- Whether what the organisation keeps should be measured again: ten minutes after the last time, or
  -- sooner where it is full and may just have deleted something.
  if p_wrote then
    select o.measured_at is null or o.measured_at < now() - interval '10 minutes'
      or (o.stored_bytes >= p.org_stored_mb * 1048576::bigint and o.measured_at < now() - interval '20 seconds')
    into v_due from servie.organisations o, servie.platform p where o.id = v_org;
  end if;
  return coalesce(v_due, false);
end
$$;

-- ---------- the pause of one organisation ----------

-- The function keeps the pause of the whole service in mind for a minute, and that of one organisation
-- never: the hint tells them apart.
create or replace function servie.refuse_while_paused() returns void
language plpgsql stable
set search_path = ''
as $$
declare
  v_until timestamptz;
begin
  select p.paused_until into v_until from servie.platform p where p.paused_until > now();
  if found then
    raise exception using errcode = 'SV503', hint = 'service',
      message = 'Servie is paused until ' || to_char(v_until at time zone 'UTC', 'FMDD FMMonth YYYY');
  end if;
  select o.paused_until into v_until from servie.organisations o
  where o.id = servie.current_org() and o.paused_until > now();
  if found then
    raise exception using errcode = 'SV503', hint = 'organisation',
      message = 'Servie is paused until ' || to_char(v_until at time zone 'UTC', 'FMDD FMMonth YYYY');
  end if;
end
$$;

-- enter() and enter_public() of 0004 look before they set the organisation. Their successors look again
-- once it is known, and only they can be called.
alter function servie.enter(uuid, uuid, text) rename to enter_member;
alter function servie.enter_public(text) rename to enter_anybody;
revoke all on function servie.enter_member(uuid, uuid, text), servie.enter_anybody(text) from servie_api;

create function servie.enter(p_account uuid, p_session uuid, p_address text) returns servie.users
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user servie.users := servie.enter_member(p_account, p_session, p_address);
begin
  perform servie.refuse_while_paused();
  return v_user;
end
$$;

create function servie.enter_public(p_address text) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := servie.enter_anybody(p_address);
begin
  perform servie.refuse_while_paused();
  return v_org;
end
$$;

-- For the operator only: ends every pause, after a ceiling was raised. One that is still passed comes
-- back within about fifty calls.
create function servie.resume() returns void
language sql
set search_path = ''
as $$
  update servie.platform set paused_until = null;
  update servie.organisations set paused_until = null where paused_until is not null;
$$;

-- ---------- how many organisations ----------

alter function servie.registration_refusal(servie.google_account) rename to registration_rule;
create function servie.registration_refusal(p_google servie.google_account) returns text
language sql stable
set search_path = ''
as $$
  -- Why this account may not register an organisation now, or null: the rules of 0060, then the places.
  select coalesce(servie.registration_rule(p_google), case
    when (select count(*) from servie.organisations) >= (select p.organisations from servie.platform p)
    then 'Servie is taking no new organisations at the moment' end)
$$;

-- ---------- how near the ceilings are ----------

create function servie.service_use() returns jsonb
language sql stable
security definer
set search_path = ''
as $$
  -- Public: shares of the ceilings of the whole service, and nothing of any organisation.
  select jsonb_build_object(
    'month', to_char(now() at time zone 'UTC', 'YYYY-MM'),
    'calls', least(100, floor(100.0 * u.calls / greatest(p.calls_per_month, 1))),
    'answered', least(100, floor(100.0 * u.answered / greatest(p.answered_mb_per_month * 1048576::bigint, 1))),
    'database', least(100, floor(100.0 * pg_catalog.pg_database_size(current_database()) / greatest(p.database_mb * 1048576::bigint, 1))))
  from servie.platform p, (
    select coalesce(sum(d.calls), 0) as calls, coalesce(sum(d.answered), 0) as answered
    from servie.usage_days d where d.day >= date_trunc('month', now() at time zone 'UTC')::date
  ) u
$$;

revoke all on function
  servie.registration_refusal(servie.google_account), servie.count_call(bigint, boolean, integer, integer, boolean), servie.enter(uuid, uuid, text), servie.enter_public(text),
  servie.resume(), servie.service_use()
from public;
grant execute on function
  servie.count_call(bigint, boolean, integer, integer, boolean), servie.enter(uuid, uuid, text), servie.enter_public(text),
  servie.service_use()
to servie_api;
