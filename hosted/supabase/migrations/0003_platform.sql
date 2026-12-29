-- Servie, migration 0003: addresses, memberships, the service's own settings and the counters.
--
-- None of these tables has a policy or a grant. The function works through the functions of 0004 and
-- 0005, which say what an account may see of an organisation it is not in: nothing.

-- ---------- who is in an organisation ----------

create table servie.memberships (
  org_id uuid not null references servie.organisations (id) on delete cascade,
  user_id integer not null,
  google_sub text not null,  -- Google's own number for the account: it outlives an address
  joined_at timestamptz not null default now(),
  primary key (org_id, user_id),
  unique (org_id, google_sub),
  foreign key (org_id, user_id) references servie.users (org_id, id) on delete cascade
);
create index memberships_google_sub_idx on servie.memberships (google_sub);

comment on table servie.memberships is
  'Which Google account is which person of an organisation. A person without one was added by e-mail and has not signed in yet.';

-- An account finds the organisations that added its address, across all of them.
create index users_email_idx on servie.users (email);

-- ---------- addresses ----------

create function servie.address_shape(address text) returns boolean
language sql immutable
set search_path = ''
as $$
  -- The length first, so that a very long text costs nothing.
  select address is not null
     and octet_length(address) between 3 and 32
     and address ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$'
     and position('--' in address) = 0
$$;

create function servie.address_skeleton(address text) returns text
language sql immutable
set search_path = ''
as $$
  -- What an address looks like to an eye in a hurry: no hyphens, "rn" as "m", "vv" as "w", and 0, 1
  -- and i as o, l and l. Two addresses with one skeleton are taken for one another.
  select translate(
    replace(replace(replace(lower(coalesce(address, '')), '-', ''), 'rn', 'm'), 'vv', 'w'),
    '01i', 'oll'
  )
$$;

create table servie.addresses (
  address text primary key check (servie.address_shape(address)),
  skeleton text not null unique generated always as (servie.address_skeleton(address)) stored,
  -- null once the organisation is gone: the address stays taken, so that nobody inherits its links
  org_id uuid unique references servie.organisations (id) on delete set null,
  taken_at timestamptz not null default now()
);

create table servie.reserved_addresses (word text primary key);

insert into servie.reserved_addresses (word)
select unnest(string_to_array(
  'www app api auth admin o assets static cdn mail smtp ftp ns status support help docs blog about '
  'platform sign-in sign-out register welcome organisations workspaces invitations privacy terms '
  'survey reports dev test demo example localhost security abuse postmaster root new account login '
  'administrator signin signup signout logout callback oauth oauth2 sso saml accounts billing '
  'payments secure verify password reset settings dashboard home legal contact operator owner '
  'official system internal staging webmail email imap pop pop3 mx dns wpad isatap autodiscover '
  'autoconfig mta-sts dmarc hostmaster webmaster noreply info vpn ssh sftp git proxy gateway origin '
  'edge console portal files media images download health metrics database google supabase github '
  'cloudflare microsoft apple orbit svcland tickets tasks inventory request requests walls', ' '));

create function servie.address_refusal(address text) returns text
language sql stable
set search_path = ''
as $$
  -- Why an address cannot be had: shape, reserved or taken; null where it can. One held for an
  -- organisation that is gone is taken like any other, and so is a look-alike.
  select case
    when not servie.address_shape(address) then 'shape'
    when servie.address_skeleton(address) like '%' || servie.address_skeleton('servie') || '%'
      or exists (
        select 1 from servie.reserved_addresses r
        where servie.address_skeleton(r.word) in (
          servie.address_skeleton(address),
          -- "www2" and "api1" read as the word they begin with
          servie.address_skeleton(regexp_replace(address, '([a-z])[0-9]{1,2}$', '\1'))
        )
      ) then 'reserved'
    when exists (
      select 1 from servie.addresses a
      where a.skeleton = servie.address_skeleton(address_refusal.address)
    ) then 'taken'
  end
$$;

-- ---------- the service's own settings ----------

create table servie.platform (
  only_row boolean primary key default true check (only_row),
  registration_open boolean not null default true,
  -- while true only the addresses of servie.registrants may register an organisation
  listed_only boolean not null default true,
  organisations_per_account integer not null default 3,
  organisations_per_day integer not null default 10,
  people_per_organisation integer not null default 200,
  -- of the whole database, which is shared: the other application stops at 350
  database_mb integer not null default 300,
  -- of the 500,000 calls a month that the free plan gives to all functions together
  calls_per_month integer not null default 300000,
  paused_until timestamptz,
  terms_version text not null default 'servie-1',
  dpa_version text not null default 'servie-1'
);
insert into servie.platform default values;

create table servie.registrants (
  email text primary key check (email = lower(btrim(email)))
);

comment on table servie.registrants is
  'The verified Google addresses that may register an organisation while platform.listed_only is on.';

create function servie.platform_full() returns boolean
language sql stable
set search_path = ''
as $$
  select pg_catalog.pg_database_size(current_database()) > p.database_mb * 1048576::bigint
  from servie.platform p
$$;

-- ---------- the counters ----------

create table servie.usage_days (
  day date not null,
  org_id uuid not null,  -- no reference: the calls of an organisation that is gone still count
  -- one of four rows, by chance: requests at the same moment rarely wait for each other
  shard smallint not null,
  calls integer not null default 0,
  primary key (day, org_id, shard)
);

create function servie.count_call() returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'UTC')::date;
  v_month date := date_trunc('month', now() at time zone 'UTC')::date;
  v_total bigint;
begin
  -- The last statement of each request, so that its row is locked for no longer than the commit.
  insert into servie.usage_days as u (day, org_id, shard, calls)
  values (v_today, servie.current_org(), floor(random() * 4), 1)
  on conflict (day, org_id, shard) do update set calls = u.calls + 1;
  -- About one call in fifty adds up the month, and stops the service at its ceiling.
  if random() < 0.02 then
    select coalesce(sum(u.calls), 0) into v_total from servie.usage_days u where u.day >= v_month;
    update servie.platform p set paused_until = v_month + interval '1 month'
    where v_total >= p.calls_per_month
      and (p.paused_until is null or p.paused_until < v_month + interval '1 month');
  end if;
end
$$;

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'memberships', 'addresses', 'reserved_addresses', 'platform', 'registrants', 'usage_days'
  ] loop
    execute format('alter table servie.%I enable row level security', v_table);
    execute format('alter table servie.%I force row level security', v_table);
  end loop;
end
$$;
