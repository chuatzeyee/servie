// How far the ticket uploads reach (backend/app/ticket_store.py: dataset_bounds, accounted_through).
import type { Db } from "./db.ts";
import { sql } from "./sql.ts";
import { addDays, dayOf, weekday } from "./time.ts";

export const DATASETS = ["interaction", "incident"] as const;
export type Dataset = typeof DATASETS[number];
export type Bounds = Record<Dataset, { first: string | null; last: string | null }>;

const FRIDAY = 4, SUNDAY = 6;

/** The first and last day on which a ticket of each kind was opened. */
export async function datasetBounds(db: Db): Promise<Bounds> {
  const rows = await db.all<{ dataset: Dataset; first: string; last: string }>(
    sql`select b.dataset, min(r.opened) as first, max(r.opened) as last
        from ticket_rows r join ticket_batches b on b.id = r.batch_id where r.opened is not null group by b.dataset`);
  const found = new Map(rows.map((row) => [row.dataset, { first: dayOf(row.first), last: dayOf(row.last) }]));
  return Object.fromEntries(DATASETS.map((dataset) => [dataset, found.get(dataset) ?? { first: null, last: null }])) as Bounds;
}

/** The last day that a kind's uploads account for. Walk-ups that end on a Friday or a Saturday cover the
 * closed weekend too; incidents, which arrive around the clock, do not. */
export const accountedThrough = (dataset: Dataset, last: string | null): string | null =>
  last === null || dataset !== "interaction" || weekday(last) < FRIDAY ? last : addDays(last, SUNDAY - weekday(last));
