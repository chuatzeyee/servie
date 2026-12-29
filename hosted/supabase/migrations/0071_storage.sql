-- Servie, migration 0071: what one organisation may keep and export.

create function servie.measure_organisation() returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_org uuid := servie.current_org();
  v_table regclass;
  v_size text;
  v_bytes bigint;
  v_total bigint := 0;
begin
  -- Reads every row of the organisation, so the function calls it at most every ten minutes, after an
  -- answer and not before it. Whoever comes while another measures goes away.
  if v_org is null or not pg_try_advisory_xact_lock(hashtext('servie.measure'), hashtext(v_org::text)) then
    return null;
  end if;
  -- Every table with an org_id: the tickets, what the search keeps of them, the parts of an import that is
  -- not finished, answers kept ready. Column by column, as the size of a whole row would unpack it.
  for v_table, v_size in
    select c.oid::regclass, (
      select string_agg(format('coalesce(pg_column_size(t.%I), 0)', x.attname), ' + ')
      from pg_catalog.pg_attribute x where x.attrelid = c.oid and x.attnum > 0 and not x.attisdropped)
    from pg_catalog.pg_class c
    join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped
    where c.relnamespace = 'servie'::regnamespace and c.relkind = 'r' and c.relname <> 'usage_days'
  loop
    execute format('select coalesce(sum(28 + %s), 0) from %s t where t.org_id = $1', v_size, v_table) into v_bytes using v_org;
    v_total := v_total + v_bytes;
  end loop;
  -- Indexes and unfilled pages add 15 to 30 per cent (measured with 20,000 tickets).
  v_total := (v_total * 1.3)::bigint;
  update servie.organisations o set stored_bytes = v_total, measured_at = clock_timestamp() where o.id = v_org;
  return v_total;
end
$$;

create function servie.refuse_when_full() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Before a statement that adds rows of a kind that people make. What the service writes by itself, such
  -- as the record of a deletion, is never refused: an organisation must be able to delete its way out.
  if exists (
    select 1 from servie.organisations o, servie.platform p
    where o.id = servie.current_org() and o.stored_bytes >= p.org_stored_mb * 1048576::bigint
  ) then
    raise exception using errcode = 'SV409', message =
      'This organisation keeps as much as it may. Delete what is not needed, such as old ticket imports, and try again in a few minutes';
  end if;
  if tg_nargs > 0 then
    perform servie.check_room();
  end if;
  return null;
end
$$;

create function servie.refuse_more_assets() returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select count(*) from servie.assets a where a.org_id = servie.current_org())
    > (select p.org_assets from servie.platform p) then
    raise exception using errcode = 'SV409', message = 'This organisation has as many assets as it may have';
  end if;
  return null;
end
$$;
create trigger refuse_more_assets after insert on servie.assets for each statement execute function servie.refuse_more_assets();

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'tasks', 'task_comments', 'task_checklist_items', 'task_milestones', 'huddles', 'huddle_items', 'huddle_minutes',
    'assets', 'stocktake_records', 'intake_requests', 'org_logo', 'chat_questions'
  ] loop
    execute format('create trigger refuse_when_full before insert on servie.%I for each statement '
      'execute function servie.refuse_when_full()', v_table);
  end loop;
  -- Imports stop at the size of the whole database too. The parts of a ticket import (migration 0031) are
  -- refused and not its end, which only moves what is already here.
  foreach v_table in array array['kb_import_parts', 'ticket_imports', 'ticket_import_parts'] loop
    if to_regclass('servie.' || v_table) is not null then
      execute format('create trigger refuse_when_full before insert on servie.%I for each statement '
        'execute function servie.refuse_when_full(''import'')', v_table);
    end if;
  end loop;
end
$$;

create function servie.check_export(p_start boolean) returns void
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', now() at time zone 'UTC')::date;
  v_left bigint;
  v_stored bigint;
begin
  -- An export of everything is about six tenths of what is stored (measured). It starts only where the
  -- month has room for all of it, and a part is refused once the month's share is used up.
  select p.org_exported_mb_per_month * 1048576::bigint
    - (select coalesce(sum(u.exported), 0) from servie.usage_days u where u.day >= v_month and u.org_id = servie.current_org()),
    (select o.stored_bytes from servie.organisations o where o.id = servie.current_org())
  into v_left, v_stored from servie.platform p;
  if v_left <= 0 or (p_start and v_left < coalesce(v_stored, 0) * 0.6) then
    raise exception using errcode = 'SV429', message =
      'This organisation has exported as much as it may this month. Try again on '
      || to_char(v_month + interval '1 month', 'FMDD FMMonth YYYY') || ', or write to the operator if it cannot wait';
  end if;
end
$$;

revoke all on function
  servie.measure_organisation(), servie.refuse_when_full(), servie.refuse_more_assets(), servie.check_export(boolean)
from public;
grant execute on function servie.measure_organisation(), servie.check_export(boolean) to servie_api;
