-- Servie, migration 0050: how much of the AI service's free plan may be used, and by whom.
--
-- Every call is counted here before it is made, at the most that it can take, and set to what the
-- service counted when the answer has come. A call that is never settled stays spent. Groq's limits are
-- those of its whole account (hosted/README.md), so one organisation could use up everybody's: each has
-- a part of its own. Nothing that was asked or answered is written down.

alter table servie.platform
  -- the operator's switch: off for every organisation at once
  add column ai_on boolean not null default true,
  -- why it went off by itself: the account turned out not to be on the free plan
  add column ai_stopped text,
  add column ai_calls_per_minute integer not null default 8,
  add column ai_tokens_per_minute integer not null default 7500,
  add column ai_calls_per_day integer not null default 90,
  add column ai_tokens_per_day integer not null default 180000,
  add column ai_org_calls_per_day integer not null default 30,
  add column ai_org_tokens_per_day integer not null default 60000;

create table servie.ai_calls (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null,  -- no reference: what an organisation that is gone has used still counts
  made_at timestamptz not null default clock_timestamp(),
  tokens integer not null check (tokens >= 0),
  settled boolean not null default false
);
create index ai_calls_made_at_idx on servie.ai_calls (made_at);
alter table servie.ai_calls enable row level security;
alter table servie.ai_calls force row level security;

create function servie.reserve_ai(p_tokens integer) returns table (call uuid, refusal text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_org uuid := servie.current_org();
  v_limits servie.platform;
  v_now timestamptz;
  v_used record;
begin
  if v_org is null or p_tokens is null or p_tokens < 1 then
    raise exception 'an organisation and a number of tokens are needed' using errcode = '22023';
  end if;
  -- One at a time for the whole service: calls at the same moment are counted one after another. The
  -- lock is on a row of its own table, so that nothing else waits for it.
  perform 1 from servie.ai_turn for update;
  v_now := clock_timestamp();
  select * into v_limits from servie.platform;
  if not v_limits.ai_on then
    return query select null::uuid, 'off';
    return;
  end if;
  delete from servie.ai_calls where made_at < v_now - interval '2 days';
  -- Days of 24 hours and minutes of 60 seconds up to now, as Groq gives back what was used little by little.
  select count(*) as calls, coalesce(sum(c.tokens), 0) as tokens,
         count(*) filter (where c.org_id = v_org) as org_calls,
         coalesce(sum(c.tokens) filter (where c.org_id = v_org), 0) as org_tokens,
         count(*) filter (where c.made_at > v_now - interval '1 minute') as minute_calls,
         coalesce(sum(c.tokens) filter (where c.made_at > v_now - interval '1 minute'), 0) as minute_tokens
    into v_used
  from servie.ai_calls c where c.made_at > v_now - interval '24 hours';
  if v_used.org_calls >= v_limits.ai_org_calls_per_day or v_used.org_tokens + p_tokens > v_limits.ai_org_tokens_per_day then
    return query select null::uuid, 'organisation';
  elsif v_used.calls >= v_limits.ai_calls_per_day or v_used.tokens + p_tokens > v_limits.ai_tokens_per_day then
    return query select null::uuid, 'service';
  elsif v_used.minute_calls >= v_limits.ai_calls_per_minute or v_used.minute_tokens + p_tokens > v_limits.ai_tokens_per_minute then
    return query select null::uuid, 'minute';
  else
    return query insert into servie.ai_calls (org_id, made_at, tokens) values (v_org, v_now, p_tokens) returning id, null::text;
  end if;
end
$$;

create table servie.ai_turn (only_row boolean primary key default true check (only_row));
insert into servie.ai_turn default values;
alter table servie.ai_turn enable row level security;
alter table servie.ai_turn force row level security;

create function servie.settle_ai(p_call uuid, p_tokens integer, p_not_free boolean) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Once, for a call of this organisation, and never more than four times what one call may take, so
  -- that no single answer can empty the day.
  update servie.ai_calls c
  set settled = true, tokens = least(greatest(p_tokens, 0), 4 * p.ai_tokens_per_minute)
  from servie.platform p
  where c.id = p_call and c.org_id = servie.current_org() and not c.settled;
  -- The call may have been charged for: nothing more is sent until the operator has looked. Only
  -- together with a call that was really made.
  if p_not_free and found then
    update servie.platform p set ai_on = false, ai_stopped = 'the account is not on the free plan' where p.ai_on;
  end if;
end
$$;

create function servie.ai_state() returns table (available boolean, calls integer, calls_per_day integer)
language sql stable
security definer
set search_path = ''
as $$
  -- The switch, and what the caller's own organisation has used. Nothing of the others.
  select p.ai_on,
         (select count(*)::integer from servie.ai_calls c
          where c.org_id = servie.current_org() and c.made_at > clock_timestamp() - interval '24 hours'),
         p.ai_org_calls_per_day
  from servie.platform p
$$;

revoke all on function servie.reserve_ai(integer), servie.settle_ai(uuid, integer, boolean), servie.ai_state() from public;
grant execute on function servie.reserve_ai(integer), servie.settle_ai(uuid, integer, boolean), servie.ai_state() to servie_api;
