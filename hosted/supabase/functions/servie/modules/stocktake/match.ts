// Which asset of a room a spoken or typed number means (match_asset in backend/app/routes/stocktake.py).
// The database compares: a room may hold more numbers than the function has time to read.
import type { Db } from "../../shared/db.ts";
import { sql } from "../../shared/sql.ts";
import { strip } from "../../shared/text.ts";

/** Fewer digits than this are too few to tell assets apart by. */
const FEWEST_DIGITS = 4;
const SHOWN = 5;
/** What Python's \s takes, and the punctuation of inventory numbers. */
const BETWEEN = "[ \\u0009-\\u000d\\u001c-\\u001f\\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000_/.-]";

/** The number as it is, then without case, spaces and punctuation, then its digits only, then digits
 * that it ends with. The first of these that fits anything decides: one asset is the match, several
 * are candidates to choose from. */
export async function matchAsset(db: Db, warehouse: number, heard: string): Promise<{ match?: number; candidates: number[] }> {
  const said = strip(heard);
  const digits = said.replace(/[^0-9]/g, "");
  const found = await db.one<{ tier: number; ids: number[] }>(sql`
    with said as (select ${said}::text as whole, lower(regexp_replace(${said}, ${BETWEEN}, '', 'g')) as plain, ${digits}::text as digits),
    numbers as (
      select id, inventory_number as whole, lower(regexp_replace(inventory_number, ${BETWEEN}, '', 'g')) as plain,
        regexp_replace(inventory_number, '[^0-9]', '', 'g') as digits
      from assets where warehouse_id = ${warehouse}),
    fits as (
      select n.id, case
        when n.whole = s.whole then 1
        when s.plain <> '' and n.plain = s.plain then 2
        when length(s.digits) < ${FEWEST_DIGITS} then null
        when n.digits = s.digits then 3
        when right(n.digits, length(s.digits)) = s.digits then 4 end as tier
      from numbers n, said s)
    select tier, array_agg(id order by id) as ids from fits where tier is not null group by tier order by tier limit 1`);
  if (!found) return { candidates: [] };
  if (found.ids.length === 1) return { match: found.ids[0], candidates: [] };
  return { candidates: found.tier === 4 ? found.ids.slice(0, SHOWN) : found.ids };
}
