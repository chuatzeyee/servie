-- Servie, migration 0030: people in ticket data are numbers (backend/app/ticket_people.py).
--
-- A name becomes a UIN: a hash with a secret of the organisation's own, so that neither the database's
-- rows nor another organisation's numbers can be used to try out a name. The secret is random, made when
-- it is first needed, and no role but the owner of the schema can read it: the function sends names here
-- and gets numbers back.

create table servie.ticket_secrets (
  org_id uuid primary key references servie.organisations (id) on delete cascade,
  secret bytea not null check (octet_length(secret) between 32 and 64)
);
alter table servie.ticket_secrets enable row level security;
alter table servie.ticket_secrets force row level security;

create function servie.hmac_pad(p_secret bytea, p_with integer) returns bytea
language plpgsql immutable
set search_path = ''
as $$
declare
  v_pad bytea := decode(repeat(lpad(to_hex(p_with), 2, '0'), 64), 'hex');
begin
  for v_at in 0 .. octet_length(p_secret) - 1 loop
    v_pad := set_byte(v_pad, v_at, get_byte(p_secret, v_at) # p_with);
  end loop;
  return v_pad;
end
$$;

create function servie.ticket_pads(out p_inner bytea, out p_outer bytea)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_secret bytea;
begin
  -- The two halves of HMAC-SHA256 for the organisation of this transaction.
  select s.secret into v_secret from servie.ticket_secrets s where s.org_id = servie.current_org();
  if not found then
    -- gen_random_uuid draws from the system's own secure source, 122 bits each
    insert into servie.ticket_secrets (org_id, secret)
    select servie.current_org(), sha256(convert_to(string_agg(gen_random_uuid()::text, ''), 'UTF8')) from generate_series(1, 4)
    on conflict (org_id) do nothing;
    select s.secret into strict v_secret from servie.ticket_secrets s where s.org_id = servie.current_org();
  end if;
  p_inner := servie.hmac_pad(v_secret, 54);
  p_outer := servie.hmac_pad(v_secret, 92);
end
$$;

create function servie.ticket_uin(p_inner bytea, p_outer bytea, p_plain text) returns text
language plpgsql immutable parallel safe
as $$
declare
  v_bits bigint := ('x' || encode(substr(sha256(p_outer || sha256(p_inner || convert_to('ticket-person:' || p_plain, 'UTF8'))), 1, 8), 'hex'))::bit(64)::bigint;
begin
  -- The first 64 bits of the hash, modulo 10^10, in steps that do not overflow.
  return 'UIN-' || lpad(((((((v_bits >> 32) & 4294967295) * 65536 + ((v_bits >> 16) & 65535)) % 10000000000) * 65536
    + (v_bits & 65535)) % 10000000000)::text, 10, '0');
end
$$;

-- To find a name in a text, every run of words in it would have to be hashed. These two say which runs
-- are worth it: how many words the name has, and a short number, just as secret, of its first one.
-- Null for a person that something else added: then every run is tried.
alter table servie.ticket_people add column words smallint;
alter table servie.ticket_people add column first_word integer;

create function servie.ticket_uins(p_plain text[]) returns table (uin text, words smallint, first_word integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pads record := servie.ticket_pads();
begin
  -- For names that are already in their one spelling (modules/tickets/people.ts, normalised).
  return query
  select servie.ticket_uin(v_pads.p_inner, v_pads.p_outer, n.plain),
    cardinality(string_to_array(n.plain, ' '))::smallint,
    right(servie.ticket_uin(v_pads.p_inner, v_pads.p_outer, 'first word: ' || split_part(n.plain, ' ', 1)), 5)::integer
  from unnest(p_plain) with ordinality n(plain, place) order by n.place;
end
$$;

create function servie.known_ticket_people(p_runs text[]) returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pads record;
  v_all boolean;
begin
  -- Of all runs of two to eight words in these texts, those that are the name of somebody seen before.
  select bool_or(p.words is null or p.first_word is null) into v_all from servie.ticket_people p where p.org_id = servie.current_org();
  if v_all is null then
    return array[]::text[];
  end if;
  v_pads := servie.ticket_pads();
  return array(
    with run as materialized (
      select r.place, string_to_array(r.run, ' ') as words from unnest(p_runs) with ordinality r(run, place)
    ), word as materialized (
      select run.place, w.word collate "C" as word, w.first from run, unnest(run.words) with ordinality w(word, first)
    ), start as materialized (
      select distinct w.word, p.words
      from (select d.word, right(servie.ticket_uin(v_pads.p_inner, v_pads.p_outer, 'first word: ' || d.word), 5)::integer as tag
            from (select distinct word.word from word) d where not v_all) w
      join servie.ticket_people p on p.org_id = servie.current_org() and p.first_word = w.tag and p.words between 2 and 8
      union all
      select d.word, n.words from (select distinct word.word from word) d, generate_series(2, 8) n(words) where v_all
    ), tried as (
      select distinct array_to_string(run.words[word.first : word.first + start.words - 1], ' ') as plain
      from word join start on start.word = word.word join run on run.place = word.place
      where word.first + start.words - 1 <= cardinality(run.words)
    )
    select t.plain from tried t
    where servie.ticket_uin(v_pads.p_inner, v_pads.p_outer, t.plain) in
      (select p.uin from servie.ticket_people p where p.org_id = servie.current_org())
  );
end
$$;

revoke all on function servie.hmac_pad(bytea, integer), servie.ticket_pads(), servie.ticket_uin(bytea, bytea, text),
  servie.ticket_uins(text[]), servie.known_ticket_people(text[]) from public;
grant execute on function servie.ticket_uins(text[]), servie.known_ticket_people(text[]) to servie_api;
