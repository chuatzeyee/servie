// The uploads, what they cover and what is missing (backend/app/routes/tickets.py, sources; ticket_backfill.py).
import { clock } from "../../shared/clock.ts";
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { accountedThrough, DATASETS, type Dataset, datasetBounds } from "../../shared/ticket_dates.ts";
import { addDays, dayOf, daysBetween, utcIso } from "../../shared/time.ts";
import { EVERY, findGaps, live, openedDays } from "./store.ts";

interface Ack {
  id: number;
  dataset: string;
  date_from: string;
  date_to: string;
  reason: string;
}

async function sourceOf(db: Db, dataset: Dataset, acks: readonly Ack[], today: string) {
  const days = await openedDays(db, dataset);
  const count = await db.value<number>(sql`select count(*) ${live({ ...EVERY, scope: dataset })}`);
  const uploaded = await db.value<string | null>(sql`select max(created_at) from ticket_batches where dataset = ${dataset}`);
  const last = days.at(-1) ?? null;
  // walk-ups through Friday cover the closed weekend; `last` stays the day of the last ticket
  const through = accountedThrough(dataset, last);
  return {
    dataset, first: days[0] ?? null, last, rows: count,
    gaps: findGaps(days).map(([from, to]) => {
      // one that spans the whole gap still holds after a later upload has shrunk it
      const ack = acks.find((one) => one.dataset === dataset && one.date_from <= from && one.date_to >= to);
      return { dataset, from, to, acknowledged: ack !== undefined, reason: ack?.reason ?? "", ack_id: ack?.id ?? null };
    }),
    // an export of today never covers today
    missing_since: through !== null && through < addDays(today, -1) ? addDays(through, 1) : null,
    stale_days: through ? Math.max(0, daysBetween(through, today)) : null,
    last_upload_at: utcIso(uploaded ?? null),
  };
}

interface Upload {
  id: number;
  filename: string;
  dataset: string;
  row_count: number;
  live_rows: number;
  first: string | null;
  last: string | null;
  uploader: number;
  full_name: string;
  created_at: string;
}

export async function sources(db: Db) {
  const { today } = await clock(db);
  const acks = await db.all<Ack>(sql`select id, dataset, date_from, date_to, reason from ticket_gap_acks order by id`);
  const datasets = [];
  for (const dataset of DATASETS) datasets.push(await sourceOf(db, dataset, acks, today));
  // a row counts within its own kind
  const batches = await db.all<Upload>(sql`
    with counted as (
      ${DATASETS.map((dataset) => sql`select r.batch_id, count(*) as n ${live({ ...EVERY, scope: dataset })} group by r.batch_id`).reduce((a, b) => sql`${a} union all ${b}`)}
    ), spans as (select batch_id, min(opened) as first, max(opened) as last from ticket_rows group by batch_id)
    select b.id, b.filename, b.dataset, b.row_count, coalesce(c.n, 0)::int as live_rows, s.first, s.last, u.id as uploader, u.full_name, b.created_at
    from ticket_batches b join users u on u.id = b.uploaded_by_id
    left join counted c on c.batch_id = b.id left join spans s on s.batch_id = b.id order by b.created_at desc, b.id desc`);
  return {
    datasets,
    batches: batches.map(({ first, last, uploader, full_name, created_at, ...batch }) => ({
      ...batch, first_opened: first && dayOf(first), last_opened: last && dayOf(last), uploaded_by: { id: uploader, full_name }, created_at: utcIso(created_at),
    })),
  };
}

// ---------- the months that the bookmark should export again ----------

const MOST_TICKET_MONTHS = 24, MOST_SURVEY_MONTHS = 60;
const TABLES = { incident: "incident", interaction: "interaction", survey: "asmt_metric_result" };

function nextMonth(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return `${year + Math.floor(number / 12)}-${String(number % 12 + 1).padStart(2, "0")}`;
}

function monthsBetween(first: string, last: string): string[] {
  const found: string[] = [];
  for (let month = first.slice(0, 7); month <= last.slice(0, 7); month = nextMonth(month)) found.push(month);
  return found;
}

/** Months whose finished tickets all say when, and that no gap touches: nothing to fetch again. */
async function completeMonths(db: Db, dataset: string): Promise<Set<string>> {
  const whole = await db.values<string>(sql`
    select to_char(r.opened at time zone 'UTC', 'YYYY-MM') as month ${live({ ...EVERY, scope: dataset }, [sql`r.opened is not null`])} group by 1
    having count(*) filter (where (r.state ilike 'closed%' or r.state ilike 'resolved%') and r.resolved_at is null and r.closed_at is null) = 0`);
  const gapped = new Set(findGaps(await openedDays(db, dataset)).flatMap(([from, to]) => monthsBetween(from, to)));
  return new Set(whole.filter((month) => !gapped.has(month)));
}

/** The past months to export again in full, the newest first, and how many are left in all. */
export async function backfill(db: Db) {
  const { today } = await clock(db);
  const starts = Object.values(await datasetBounds(db)).flatMap(({ first }) => first ?? []);
  if (!starts.length) return { jobs: [], left: 0 };
  const done = new Set(await db.values<string>(sql`select dataset || ' ' || month from ticket_backfills`));
  const complete: Record<string, Set<string>> = { survey: new Set() };
  for (const dataset of DATASETS) complete[dataset] = await completeMonths(db, dataset);
  // this month's tickets come with every everyday export; its surveys do not
  const wanted = monthsBetween(starts.sort()[0], today).reverse().flatMap((month) =>
    (Object.keys(TABLES) as (keyof typeof TABLES)[]).filter((dataset) =>
      !done.has(`${dataset} ${month}`) && !complete[dataset].has(month) && (dataset === "survey" || month !== today.slice(0, 7))
    ).map((dataset) => ({ dataset, table: TABLES[dataset], month, from: `${month}-01`, to: `${nextMonth(month)}-01` })));
  const surveys = wanted.filter(({ dataset }) => dataset === "survey"), tickets = wanted.filter(({ dataset }) => dataset !== "survey");
  return { jobs: [...surveys.slice(0, MOST_SURVEY_MONTHS), ...tickets.slice(0, MOST_TICKET_MONTHS)], left: wanted.length };
}
