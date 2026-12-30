// backend/app/routes/stocktake.py
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse, sqlState } from "../../shared/errors.ts";
import { getLocked } from "../../shared/lists.ts";
import { isoSql, sendJson, sendRows } from "../../shared/rows.ts";
import { sql, type Sql } from "../../shared/sql.ts";
import { ASSET, assetOut, ASSETS, assetsOut, recordMovement, WAREHOUSE, warehouseName } from "../inventory/assets.ts";
import { matchAsset } from "./match.ts";

interface Session {
  id: number;
  warehouse_id: number;
  quarter: string;
  closed_at: string | null;
}

const ALREADY_OPEN = "A stocktake is already open for this warehouse. Finish it first";
const UNIQUE = "23505";

const sessions = (where: Sql): Sql => sql`
  select json_build_object('id', s.id, 'warehouse', ${WAREHOUSE}, 'quarter', s.quarter,
    'started_at', ${isoSql(sql`s.started_at`)}, 'closed_at', ${isoSql(sql`s.closed_at`)})
  from stocktake_sessions s join warehouses w on w.id = s.warehouse_id where ${where} order by s.started_at desc, s.id desc`;

const sessionOut = (db: Db, id: number) => db.value(sessions(sql`s.id = ${id}`));

async function start(db: Db, warehouse: number, quarter: string, user: number): Promise<Session> {
  const open = sql`select 1 from stocktake_sessions where warehouse_id = ${warehouse} and closed_at is null`;
  if (await db.value(open)) refuse(409, ALREADY_OPEN);
  try {
    return await db.attempt(() => db.insert<Session>("stocktake_sessions", { warehouse_id: warehouse, quarter, started_by_id: user }));
  } catch (error) {
    if (sqlState(error) === UNIQUE) refuse(409, ALREADY_OPEN);  // somebody started one at the same moment
    throw error;
  }
}

export const routes: Routes = {
  "GET /api/stocktake/sessions": ({ db }) => sendRows(db, sessions(sql`true`)),

  "POST /api/stocktake/sessions": async ({ db, user, body }) => {
    await warehouseName(db, body.warehouse_id);
    const session = await start(db, body.warehouse_id, body.quarter, user.id);
    await logAction(db, user.id, "start_stocktake", "stocktake", session.id, { quarter: body.quarter });
    return ok(await sessionOut(db, session.id));
  },

  "POST /api/stocktake/sessions/{session_id}/sight": async ({ db, user, path, body }) => {
    // shared: several people count at once, and closing waits for them
    const session = await db.one<Session>(sql`select * from stocktake_sessions where id = ${path.session_id} for share`)
      ?? refuse(404, "Stocktake session not found");
    if (session.closed_at !== null) refuse(400, "This stocktake is closed. Start a new one to count again");
    const { match, candidates } = await matchAsset(db, session.warehouse_id, body.heard);
    if (match === undefined) {
      return ok({ matched: false, asset: null, already_sighted: false, candidates: await assetsOut(db, candidates) });
    }
    const added = await db.run(sql`insert into stocktake_records (session_id, asset_id, method, raw_heard)
      values (${session.id}, ${match}, ${body.method}, ${body.heard}) on conflict (org_id, session_id, asset_id) do nothing`);
    if (added) {
      const room = await warehouseName(db, session.warehouse_id);
      await recordMovement(db, [match], "sighted", user.id, { to: room, note: `stocktake ${session.quarter}` });
    }
    return ok({ matched: true, asset: await assetOut(db, match), already_sighted: !added, candidates: [] });
  },

  "GET /api/stocktake/sessions/{session_id}/variance": async ({ db, path }) => {
    const session = await db.one<Session>(sql`select * from stocktake_sessions where id = ${path.session_id}`)
      ?? refuse(404, "Stocktake session not found");
    return sendJson(db, sql`
      select json_build_object(
        'sighted', coalesce(json_agg(item order by number) filter (where seen), '[]'),
        'missing', coalesce(json_agg(item order by number) filter (where not seen), '[]'),
        'total_expected', count(*), 'total_sighted', count(*) filter (where seen))
      from (select a.inventory_number as number, ${ASSET} as item, r.id is not null as seen
            from ${ASSETS} left join stocktake_records r on r.asset_id = a.id and r.session_id = ${session.id}
            where a.warehouse_id = ${session.warehouse_id}) expected`);
  },

  "POST /api/stocktake/sessions/{session_id}/close": async ({ db, user, path }) => {
    const session = await getLocked<Session>(db, "stocktake_sessions", path.session_id, "Stocktake session");
    if (session.closed_at !== null) refuse(400, "This stocktake is already closed");
    await db.run(sql`update stocktake_sessions set closed_at = clock_timestamp() where id = ${session.id}`);
    await logAction(db, user.id, "close_stocktake", "stocktake", session.id);
    return ok(await sessionOut(db, session.id));
  },
};
