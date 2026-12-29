-- Servie, migration 0051: what IT help searches.
--
-- The self-hosted server keeps the words of every article and ticket in memory. Here they are rows: one
-- for each passage, with how often each word stands in it, kept up to date by triggers. So an answer never
-- comes from an article that has been replaced or a ticket that was removed. The functions run with the
-- caller's own rights, under row security.

create table servie.search_passages (
  org_id uuid not null default servie.current_org()
    references servie.organisations (id) on delete cascade,
  kind text not null check (kind in ('kb', 'ticket')),
  ref text not null,
  part integer not null,
  -- a ticket's text is read from its row when it is found; an article's part is kept here
  row_id integer,
  title text not null default '',
  body text not null default '',
  has_images boolean not null default false,
  staff_only boolean not null default false,
  length integer not null,
  -- each word once; in place of a position, how often it stands there
  words tsvector not null,
  primary key (org_id, kind, ref, part)
);
create index search_passages_row_idx on servie.search_passages (org_id, row_id) where row_id is not null;
alter table servie.search_passages enable row level security;
alter table servie.search_passages force row level security;
create policy own_organisation on servie.search_passages to servie_api
  using (org_id = (select servie.current_org()))
  with check (org_id = (select servie.current_org()));
grant select, insert, update, delete on servie.search_passages to servie_api;

create function servie.search_words(p_text text) returns setof text
language sql immutable
set search_path = ''
as $$
  -- backend/app/kb.py, tokens(): no short or common words, and no s at the end
  select case when length(w) > 3 and w like '%s' and w not like '%ss' then left(w, -1) else w end
  from (select left(m[1], 200) as w from regexp_matches(lower(p_text), '[a-z0-9]+', 'g') as m) found
  where length(w) > 1 and w <> all ('{a,an,and,are,as,at,be,by,can,do,does,for,from,how,i,if,in,is,it,my,of,on,or,the,to,what,when,where,which,who,why,will,with,you,your,me,we,our,this,that,there,their,not,no}'::text[])
$$;

create function servie.word_counts(p_text text, out length integer, out words tsvector)
language sql immutable
set search_path = ''
as $$
  -- the words are letters and digits only, so the text form of a tsvector needs no quoting
  select coalesce(sum(n), 0)::integer, coalesce(string_agg(w || ':' || least(n, 16383), ' '), '')::tsvector
  from (select w, count(*) as n from servie.search_words(p_text) as w group by w) counted
$$;

create function servie.article_parts(p_body text) returns table (part integer, body text)
language plpgsql immutable
set search_path = ''
as $$
#variable_conflict use_variable
declare
  v_line text;
begin
  -- about 1,500 characters each, cut between paragraphs
  part := 0;
  body := '';
  foreach v_line in array string_to_array(p_body, E'\n') loop
    if body <> '' and length(body) + length(v_line) > 1500 then
      return next;
      part := part + 1;
      body := '';
    end if;
    body := case when body <> '' then body || E'\n' || v_line else v_line end;
  end loop;
  if body <> '' then
    return next;
  end if;
end
$$;

create function servie.without_people(p_text text, p_names text[]) returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_text text := p_text;
  v_name text;
  v_part text;
begin
  -- backend/app/kb.py, scrub(), with PERSONAL_DATA of starter.py
  v_text := regexp_replace(v_text, '(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+', '[email]', 'g');
  v_text := regexp_replace(v_text, '(?<![\w.])\+\d[\d ()-]{7,17}\d', '[phone]', 'g');
  v_text := regexp_replace(v_text, '(?<![\w-])\(?0?\d{2,4}\)?[ -]\d{3,4}[ -]\d{3,4}(?![\w-])', '[phone]', 'g');
  v_text := regexp_replace(v_text, '(?<![\w-])(?<!\d\.)(?:(?!20)[2-9]\d{3}[ -]?\d{4}|\d{5}[ -]\d{5,6}|\d{3}-\d{4}|\d{9,11})(?![\w-])', '[phone]', 'g');
  for v_name in
    select distinct btrim(n) from unnest(p_names) as n
    -- people are numbers in ticket data; a name is there only where something went wrong before
    where length(btrim(n)) > 2 and n !~ '^\s*UIN-\d{10}\s*$'
  loop
    v_text := regexp_replace(v_text, regexp_replace(v_name, '([^[:alnum:][:space:]])', '\\\1', 'g'), '[name]', 'gi');
    foreach v_part in array regexp_split_to_array(v_name, '\s+') loop
      if length(v_part) > 2 then
        v_text := regexp_replace(v_text, '\m' || regexp_replace(v_part, '([^[:alnum:]])', '\\\1', 'g') || '\M', '[name]', 'gi');
      end if;
    end loop;
  end loop;
  return v_text;
end
$$;

create function servie.ticket_ref(p_system text, p_number text) returns text
language sql immutable
set search_path = ''
as $$
  -- backend/app/ticket_presets.py, ticket_ref(): two systems may both have a ticket 1
  select coalesce(case p_system
    when 'other' then 'Ticket'
    when 'jira-service-management' then 'Jira Service Management'
    when 'zendesk' then 'Zendesk'
    when 'freshservice' then 'Freshservice'
    when 'freshdesk' then 'Freshdesk'
    when 'servicedesk-plus' then 'ManageEngine ServiceDesk Plus'
    when 'bmc-helix' then 'BMC Helix'
    when 'ivanti' then 'Ivanti'
    when 'solarwinds' then 'SolarWinds Service Desk'
    when 'glpi' then 'GLPI'
    when 'zammad' then 'Zammad'
    when 'osticket' then 'osTicket'
  end || ' ', '') || p_number
$$;

create function servie.ticket_passage(r servie.ticket_rows, out title text, out body text)
language sql immutable
set search_path = ''
as $$
  select left(problem, 120), 'Problem: ' || problem || E'\nResolution: ' || servie.without_people(r.resolution_notes, array[r.caller, r.assigned_to])
  from (select servie.without_people(r.description, array[r.caller, r.assigned_to]) as problem) x
$$;

create function servie.index_tickets(p_numbers text[]) returns void
language sql
set search_path = ''
as $$
  -- The latest notes of each ticket that says how it was fixed.
  insert into servie.search_passages as p (kind, ref, part, row_id, title, length, words)
  select 'ticket', latest.ref, 0, latest.id, text.title, counted.length, counted.words
  from (
    select distinct on (servie.ticket_ref(b.system, r.number)) servie.ticket_ref(b.system, r.number) as ref, r.id, r
    from servie.ticket_rows r join servie.ticket_batches b on b.org_id = r.org_id and b.id = r.batch_id
    where r.org_id = (select servie.current_org()) and r.number = any (p_numbers) and r.resolution_notes <> ''
    order by servie.ticket_ref(b.system, r.number), r.id desc
  ) latest
  cross join lateral servie.ticket_passage(latest.r) text
  cross join lateral servie.word_counts(text.title || ' ' || text.title || ' ' || text.title || ' ' || text.body) counted
  on conflict (org_id, kind, ref, part) do update
  set row_id = excluded.row_id, title = excluded.title, length = excluded.length, words = excluded.words
$$;

-- Without an organisation there is nothing to do: that is the owner, deleting one with all its rows.

create function servie.tickets_added() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- an import has done this for its tickets while they arrived (servie.import_passages)
  if servie.current_org() is not null and coalesce(current_setting('servie.tickets_indexed', true), '') <> 'on' then
    perform servie.index_tickets(array(select distinct number from added where resolution_notes <> ''));
  end if;
  return null;
end
$$;

create function servie.tickets_changed() returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_numbers text[];
begin
  if servie.current_org() is null then
    return null;
  end if;
  -- a new label changes nothing here
  v_numbers := array(
    select distinct unnest(array[a.number, b.number]) from added a join removed b on b.id = a.id and b.org_id = a.org_id
    where (a.number, a.description, a.resolution_notes, a.caller, a.assigned_to, a.batch_id)
      is distinct from (b.number, b.description, b.resolution_notes, b.caller, b.assigned_to, b.batch_id));
  if cardinality(v_numbers) > 0 then
    delete from servie.search_passages p using servie.ticket_rows r
    where p.row_id = r.id and r.org_id = p.org_id and r.number = any (v_numbers);
    delete from servie.search_passages p where p.row_id in (select id from removed where number = any (v_numbers));
    perform servie.index_tickets(v_numbers);
  end if;
  return null;
end
$$;

create function servie.tickets_removed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- only the function removes a ticket and goes on; the owner deletes a whole organisation, and a row that
  -- came back in the middle of that would have none to belong to
  if servie.current_org() is not null and current_user = 'servie_api' then
    delete from servie.search_passages p where p.row_id in (select id from removed);
    -- an earlier upload may still have the ticket
    perform servie.index_tickets(array(select distinct number from removed where resolution_notes <> ''));
  end if;
  return null;
end
$$;

create trigger search_added after insert on servie.ticket_rows
  referencing new table as added for each statement execute function servie.tickets_added();
create trigger search_changed after update on servie.ticket_rows
  referencing old table as removed new table as added for each statement execute function servie.tickets_changed();
create trigger search_removed after delete on servie.ticket_rows
  referencing old table as removed for each statement execute function servie.tickets_removed();

create function servie.article_changed() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if servie.current_org() is null then
    return null;
  end if;
  if tg_op <> 'INSERT' then
    delete from servie.search_passages where kind = 'kb' and ref = old.number;
  end if;
  if tg_op <> 'DELETE' then
    insert into servie.search_passages (kind, ref, part, title, body, has_images, staff_only, length, words)
    select 'kb', new.number, p.part, new.title, p.body, new.has_images, new.staff_only, counted.length, counted.words
    from servie.article_parts(new.body) p
    cross join lateral servie.word_counts(new.title || ' ' || new.title || ' ' || new.title || ' ' || p.body) counted;
  end if;
  return null;
end
$$;

create trigger search_article after insert or update or delete on servie.kb_articles
  for each row execute function servie.article_changed();

create function servie.search(p_question text, p_most integer, p_staff boolean, p_tickets boolean)
  returns table (kind text, ref text, part integer, score double precision)
language sql stable
set search_path = ''
as $$
  -- BM25 as in backend/app/kb.py, Index.search(): k1 1.5, b 0.75. How rare a word is counts over all of
  -- the organisation's passages; what the person may not see is left out before the best are taken.
  with asked as materialized (
    select array(select distinct w from servie.search_words(p_question) as w) as terms
  ), every as (
    select count(*)::float8 as n, avg(p.length)::float8 as mean from servie.search_passages p
    where p.org_id = (select servie.current_org())
  ), hits as materialized (
    select p.kind, p.ref, p.part, p.length, p.staff_only, w.lexeme as term, w.positions[1]::float8 as times
    from servie.search_passages p, asked a, unnest(p.words) w
    where p.org_id = (select servie.current_org()) and cardinality(a.terms) > 0
      and p.words @@ (select array_to_string(terms, ' | ')::tsquery from asked)
      and w.lexeme = any (a.terms)
  ), rare as (
    select h.term, ln(1 + (e.n - count(*) + 0.5) / (count(*) + 0.5)) as weight from hits h, every e group by h.term, e.n
  )
  select h.kind, h.ref, h.part, sum(r.weight * h.times * 2.5 / (h.times + 1.5 * (0.25 + 0.75 * h.length / e.mean))) as score
  from hits h join rare r using (term), every e, asked a
  where case h.kind when 'ticket' then p_tickets else p_staff or not h.staff_only end
  group by h.kind, h.ref, h.part, a.terms
  -- one shared word is no match for a longer question
  having count(*) >= case when cardinality(a.terms) <= 2 then 1 else 2 end
  order by score desc, h.kind desc, h.ref desc, h.part desc
  limit p_most
$$;

-- ---------- an import that arrives in parts ----------

create table servie.kb_import_parts (
  org_id uuid not null default servie.current_org()
    references servie.organisations (id) on delete cascade,
  import_id uuid not null,
  part integer not null,
  articles jsonb not null,
  dropped jsonb not null,
  at timestamptz not null default clock_timestamp(),
  primary key (org_id, import_id, part)
);
alter table servie.kb_import_parts enable row level security;
alter table servie.kb_import_parts force row level security;
create policy own_organisation on servie.kb_import_parts to servie_api
  using (org_id = (select servie.current_org()))
  with check (org_id = (select servie.current_org()));
grant select, insert, update, delete on servie.kb_import_parts to servie_api;

-- What was there before this migration.
do $$
declare
  v_org uuid;
begin
  for v_org in select id from servie.organisations loop
    perform set_config('servie.org_id', v_org::text, true);
    update servie.kb_articles set number = number where org_id = v_org;
    perform servie.index_tickets(array(select distinct number from servie.ticket_rows where org_id = v_org and resolution_notes <> ''));
  end loop;
  perform set_config('servie.org_id', '', true);
end
$$;

revoke all on function
  servie.search_words(text), servie.word_counts(text), servie.article_parts(text), servie.without_people(text, text[]),
  servie.ticket_ref(text, text), servie.ticket_passage(servie.ticket_rows), servie.index_tickets(text[]),
  servie.search(text, integer, boolean, boolean),
  servie.tickets_added(), servie.tickets_changed(), servie.tickets_removed(), servie.article_changed()
from public;
grant execute on function
  servie.search_words(text), servie.word_counts(text), servie.article_parts(text), servie.without_people(text, text[]),
  servie.ticket_ref(text, text), servie.ticket_passage(servie.ticket_rows), servie.index_tickets(text[]),
  servie.search(text, integer, boolean, boolean)
to servie_api;
