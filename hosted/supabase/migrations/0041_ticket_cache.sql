-- Servie, migration 0041: figures that were computed once are kept until a ticket of the organisation
-- changes (backend/app/ticket_cache.py; here in the database, since no process outlives a request).
--
-- Each write to a table that the figures come from raises the organisation's version. An answer is kept
-- with the version that was read before it was computed, and counts only while that is still the version:
-- one computed while an upload was being saved is never taken for a current one.

create table servie.ticket_versions (
  org_id uuid primary key default servie.current_org()
    references servie.organisations (id) on delete cascade,
  version bigint not null default 1
);

create table servie.ticket_answers (
  org_id uuid not null default servie.current_org()
    references servie.organisations (id) on delete cascade,
  key text not null,
  version bigint not null,
  answer json not null,
  made_at timestamptz not null default clock_timestamp(),
  primary key (org_id, key)
);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['ticket_versions', 'ticket_answers'] loop
    execute format('alter table servie.%I enable row level security', v_table);
    execute format('alter table servie.%I force row level security', v_table);
    execute format('create policy own_organisation on servie.%I to servie_api '
      'using (org_id = (select servie.current_org())) with check (org_id = (select servie.current_org()))', v_table);
    execute format('grant select, insert, update, delete on servie.%I to servie_api', v_table);
  end loop;
end
$$;

insert into servie.ticket_versions (org_id) select id from servie.organisations;

create function servie.ticket_figures_stale() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into servie.ticket_versions as v (org_id) select distinct c.org_id from changed c
    on conflict (org_id) do update set version = v.version + 1;
  else
    -- Never a new row here: what is deleted may be the organisation itself.
    update servie.ticket_versions v set version = v.version + 1 where v.org_id in (select c.org_id from changed c);
  end if;
  return null;
end
$$;
revoke all on function servie.ticket_figures_stale() from public;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'ticket_rows', 'ticket_batches', 'ticket_rules', 'ticket_gap_acks', 'ticket_exclusions', 'survey_results', 'ticket_backfills'
  ] loop
    execute format('create trigger tickets_inserted after insert on servie.%I referencing new table as changed '
      'for each statement execute function servie.ticket_figures_stale()', v_table);
    execute format('create trigger tickets_updated after update on servie.%I referencing new table as changed '
      'for each statement execute function servie.ticket_figures_stale()', v_table);
    execute format('create trigger tickets_deleted after delete on servie.%I referencing old table as changed '
      'for each statement execute function servie.ticket_figures_stale()', v_table);
  end loop;
end
$$;
