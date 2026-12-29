-- Servie, migration 0031: imports that arrive in parts (hosted/README.md, "How files arrive").
--
-- An import is started, sent in parts, and finished. Until it is finished nothing of it is a ticket: its
-- parts lie in a table of their own, which no page reads, already cleaned of names. Finishing moves them
-- in one transaction. The number of an import is the browser's own, and the parts are counted, so that
-- each call can be sent again when its answer was lost.

create table servie.ticket_imports (
  org_id uuid not null default servie.current_org()
    references servie.organisations (id) on delete cascade,
  id uuid not null,
  user_id integer not null,
  plan json not null,              -- what was agreed at the start (modules/ticket_import/plan.ts)
  rows integer not null,           -- how many there will be
  started_at timestamptz not null default clock_timestamp(),
  touched_at timestamptz not null default clock_timestamp(),
  answer json,                     -- once it is finished
  primary key (org_id, id),
  foreign key (org_id, user_id) references servie.users (org_id, id) on delete cascade
);

create table servie.ticket_import_parts (
  org_id uuid not null default servie.current_org()
    references servie.organisations (id) on delete cascade,
  import_id uuid not null,
  part integer not null check (part >= 0),
  count integer not null,          -- rows as they were sent
  rows json not null,              -- rows as they will be stored
  people json not null,            -- the numbers of the people in them
  passages json,                   -- what the search needs of each row, null for one without notes
  unparsed integer not null,       -- dates that could not be read
  primary key (org_id, import_id, part),
  foreign key (org_id, import_id) references servie.ticket_imports (org_id, id) on delete cascade
);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['ticket_imports', 'ticket_import_parts'] loop
    execute format('alter table servie.%I enable row level security', v_table);
    execute format('alter table servie.%I force row level security', v_table);
    execute format('create policy own_organisation on servie.%I to servie_api '
      'using (org_id = (select servie.current_org())) with check (org_id = (select servie.current_org()))', v_table);
    execute format('grant select, insert, update, delete on servie.%I to servie_api', v_table);
  end loop;
end
$$;

-- What the search keeps of a ticket (migration 0051) takes a millisecond or two to work out, which for a
-- large file is far more than the end of an import may take. So it is worked out for each part as it
-- arrives, and only put in its place at the end. The two functions run with the caller's own rights.

create function servie.import_passages(p_rows json, p_description integer, p_notes integer, p_caller integer, p_helper integer) returns json
language plpgsql stable
set search_path = ''
as $$
begin
  return (
    select json_agg(case when e.value ->> p_notes <> '' then (
      select json_build_array(t.title, c.length, c.words::text)
      from servie.ticket_passage(json_populate_record(null::servie.ticket_rows, json_build_object(
        'description', e.value -> p_description, 'resolution_notes', e.value -> p_notes,
        'caller', e.value -> p_caller, 'assigned_to', e.value -> p_helper))) t
      cross join lateral servie.word_counts(t.title || ' ' || t.title || ' ' || t.title || ' ' || t.body) c
    ) end order by e.place)
    from json_array_elements(p_rows) with ordinality e(value, place)
  );
end
$$;

create function servie.place_passages(p_import uuid, p_from integer, p_to integer, p_batch integer, p_system text, p_after integer) returns integer
language plpgsql
set search_path = ''
set enable_nestloop = off  -- the number of rows in a json is not known, and guessed far too low
as $$
declare
  v_last integer;
begin
  -- For the rows of these parts, which were just stored in the same order as the tickets of p_batch behind
  -- the row p_after. The latest row of a ticket is the one that is found. Returns the last row.
  insert into servie.search_passages as s (kind, ref, part, row_id, title, length, words)
  select distinct on (servie.ticket_ref(p_system, r.number))
    'ticket', servie.ticket_ref(p_system, r.number), 0, r.id, e.value ->> 0, (e.value ->> 1)::integer, (e.value ->> 2)::tsvector
  from (
    select o.value, row_number() over (order by p.part, o.place) as at
    from servie.ticket_import_parts p cross join lateral json_array_elements(p.passages) with ordinality o(value, place)
    where p.import_id = p_import and p.part >= p_from and p.part < p_to
  ) e
  join (
    select t.id, t.number, row_number() over (order by t.id) as at
    from servie.ticket_rows t where t.batch_id = p_batch and t.id > p_after
  ) r using (at)
  where json_typeof(e.value) = 'array'
  order by servie.ticket_ref(p_system, r.number), r.id desc
  on conflict (org_id, kind, ref, part) do update
  set row_id = excluded.row_id, title = excluded.title, length = excluded.length, words = excluded.words;
  select max(t.id) into v_last from servie.ticket_rows t where t.batch_id = p_batch;
  return v_last;
end
$$;
revoke all on function servie.import_passages(json, integer, integer, integer, integer),
  servie.place_passages(uuid, integer, integer, integer, text, integer) from public;
grant execute on function servie.import_passages(json, integer, integer, integer, integer),
  servie.place_passages(uuid, integer, integer, integer, text, integer) to servie_api;

-- Tickets and survey answers together, in every upload that is kept.
alter table servie.platform add column tickets_per_organisation integer not null default 60000;

create function servie.ticket_room(out p_left integer, out p_full boolean)
language sql stable
security definer
set search_path = ''
as $$
  -- How many more tickets the organisation of this transaction may keep, and whether the whole database
  -- has reached the size at which Servie takes no more.
  select p.tickets_per_organisation
      - (select count(*) from servie.ticket_rows r where r.org_id = servie.current_org())::integer
      - (select count(*) from servie.survey_results s where s.org_id = servie.current_org())::integer,
    servie.platform_full()
  from servie.platform p
$$;
revoke all on function servie.ticket_room() from public;
grant execute on function servie.ticket_room() to servie_api;
