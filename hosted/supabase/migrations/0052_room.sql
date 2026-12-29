-- Servie, migration 0052: when nothing more is taken in.
--
-- For what can be large, or what somebody who has not signed in may send.

create function servie.check_room() returns void
language plpgsql stable
security definer
set search_path = ''
as $$
begin
  if servie.platform_full() then
    raise exception 'The service has no room for more at the moment. Nothing was saved' using errcode = 'SV503';
  end if;
end
$$;
revoke all on function servie.check_room() from public;
grant execute on function servie.check_room() to servie_api;

-- How many requests an organisation got in the last hour (modules/intake).
create index intake_requests_created_at_idx on servie.intake_requests (org_id, created_at);
