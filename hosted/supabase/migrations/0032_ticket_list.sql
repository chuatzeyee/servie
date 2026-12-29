-- Servie, migration 0032: the ticket list of an organisation with tens of thousands of tickets.

-- The newest first, as the list opens: a page is read from the index, without sorting every ticket.
create index ticket_rows_newest_idx on servie.ticket_rows (org_id, opened desc nulls last, id);

create function servie.resolution_hours(p_opened timestamptz, p_done timestamptz) returns double precision
language plpgsql immutable parallel safe
as $$
declare
  v_hours double precision := extract(epoch from p_done - p_opened)::double precision / 3600;
  v_unit constant numeric := 1152921504606846976;  -- 2^60
  v_whole double precision;
  v_exact numeric;
  v_tenths numeric;
  v_rest numeric;
begin
  -- backend/app/ticket_store.py, resolution_hours: to one decimal as Python's round() does it, by the exact
  -- value of the binary number, and a true half to the even side. round() of a numeric would take the number
  -- as it is written: 0.35 hours is a little less than 0.35.
  if v_hours is null or v_hours < 0 then
    return null;
  end if;
  v_whole := floor(v_hours * 1048576);
  v_exact := v_whole::bigint::numeric * 1099511627776 + ((v_hours * 1048576 - v_whole) * 1099511627776)::bigint::numeric;
  v_tenths := div(v_exact * 10, v_unit);
  v_rest := v_exact * 10 - v_tenths * v_unit;
  if v_rest * 2 > v_unit or (v_rest * 2 = v_unit and v_tenths % 2 = 1) then
    v_tenths := v_tenths + 1;
  end if;
  return v_tenths::double precision / 10;
end
$$;
revoke all on function servie.resolution_hours(timestamptz, timestamptz) from public;
grant execute on function servie.resolution_hours(timestamptz, timestamptz) to servie_api;

create function servie.count_tickets_anew() returns void
language sql
security definer
set search_path = ''
as $$
  -- The database plans a query by what it last counted, which it does by itself about a minute after a change.
  -- Until then a list of 50,000 tickets that just arrived is read as if there were none: for a minute after a
  -- first import it would take longer than a statement may. So the end of an import counts, in 0.2 s.
  analyze servie.ticket_rows (org_id, id, batch_id, number, opened, topic), servie.ticket_batches;
$$;
revoke all on function servie.count_tickets_anew() from public;
grant execute on function servie.count_tickets_anew() to servie_api;
