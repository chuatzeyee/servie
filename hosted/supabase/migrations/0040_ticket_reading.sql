-- Servie, migration 0040: which stored ticket rows count, for the ticket pages, the reports and the list.
--
-- These functions have no `set search_path` on purpose: only then does Postgres write their bodies into
-- the query that calls them, where the dates and the topics are known and an index can be used. So every
-- name in them is written with its schema. They run with the caller's rights, under row security.

create function servie.ticket_day_start(p_day date) returns timestamptz
language sql immutable parallel safe
as $$
  -- A ticket's time is stored as the clock on the wall showed it, marked UTC.
  select p_day::timestamp at time zone 'UTC'
$$;

create function servie.live_tickets(p_scope text, p_from date, p_to date)
returns table (
  id integer, dataset text, system text, uploaded_at timestamptz, batch_id integer, number text,
  opened timestamptz, resolved_at timestamptz, closed_at timestamptz, priority text, caller text,
  department text, incident_type text, category text, subcategory text, description text, state text,
  assignment_group text, team text, assigned_to text, location text, resolution_notes text,
  close_code text, kind text, topic text, application text, label_source text
)
language sql stable parallel safe
as $$
  -- backend/app/ticket_store.py, scoped_select: uploads overlap, so of the rows with one number in one
  -- system only the last counts, and one without a number always does. The scope ('' for both kinds)
  -- narrows what "the last" is looked for in; the days (inclusive, null for no limit) do not.
  select r.id, b.dataset, b.system, b.created_at, r.batch_id, r.number,
         r.opened, r.resolved_at, r.closed_at, r.priority, r.caller,
         r.department, r.incident_type, r.category, r.subcategory, r.description, r.state,
         r.assignment_group, r.team, r.assigned_to, r.location, r.resolution_notes,
         r.close_code, r.kind, r.topic, r.application, r.label_source
  from servie.ticket_rows r
  join servie.ticket_batches b on b.org_id = r.org_id and b.id = r.batch_id
  where (p_scope = '' or b.dataset = p_scope)
    and (p_from is null or r.opened >= servie.ticket_day_start(p_from))
    and (p_to is null or r.opened < servie.ticket_day_start(p_to + 1))
    -- not a search for a later row: thousands of rows with one number would each be compared with all
    and (r.number = '' or r.id in (
      select max(l.id)
      from servie.ticket_rows l
      join servie.ticket_batches lb on lb.org_id = l.org_id and lb.id = l.batch_id
      where l.number <> '' and (p_scope = '' or lb.dataset = p_scope)
      group by l.org_id, l.number, lb.system
    ))
$$;

create function servie.ticket_topic_class(p_topic text, p_hidden text[]) returns text
language sql immutable parallel safe
as $$
  -- backend/app/ticket_taxonomy.py, topic_class. p_hidden: the alert and facilities topics and those that
  -- a manager excluded (shared/ticket_topics.ts, hiddenTopics). "Hide alerts" is `topic <> all (p_hidden)`.
  select case
    when p_topic = any (p_hidden) then 'context'
    when p_topic like 'General %' or p_topic like 'Unclassified%' or p_topic like '%(from category)' then 'fallback'
    else 'demand'
  end
$$;

create function servie.ticket_gaps(p_dataset text) returns table (gap_from date, gap_to date)
language sql stable parallel safe
as $$
  -- backend/app/ticket_store.py, find_gaps: more than a week without a ticket is a missing upload.
  select d.before + 1, d.day - 1
  from (
    select days.day, lag(days.day) over (order by days.day) as before
    from (
      select distinct (t.opened at time zone 'UTC')::date as day
      from servie.live_tickets(p_dataset, null, null) t where t.opened is not null
    ) days
  ) d
  where d.day - d.before > 7
$$;

revoke all on function
  servie.ticket_day_start(date), servie.live_tickets(text, date, date),
  servie.ticket_topic_class(text, text[]), servie.ticket_gaps(text)
from public;
grant execute on function
  servie.ticket_day_start(date), servie.live_tickets(text, date, date),
  servie.ticket_topic_class(text, text[]), servie.ticket_gaps(text)
to servie_api;
