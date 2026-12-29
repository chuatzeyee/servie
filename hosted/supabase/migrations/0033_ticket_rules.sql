-- Servie, migration 0033: labelling every ticket again, in parts (modules/ticket_rules).
--
-- A run over all tickets takes more processor time than one request has. Each call goes on where the last
-- one stopped, and the last call of a run answers for all of it. What it has done so far is here.

create table servie.ticket_reclassifying (
  org_id uuid primary key default servie.current_org()
    references servie.organisations (id) on delete cascade,
  rules text not null,             -- a print of the rules it runs with: other rules begin again
  after_id integer not null,       -- the last ticket that has been looked at
  tally json not null,
  touched_at timestamptz not null default clock_timestamp()
);
alter table servie.ticket_reclassifying enable row level security;
alter table servie.ticket_reclassifying force row level security;
create policy own_organisation on servie.ticket_reclassifying to servie_api
  using (org_id = (select servie.current_org()))
  with check (org_id = (select servie.current_org()));
grant select, insert, update, delete on servie.ticket_reclassifying to servie_api;
