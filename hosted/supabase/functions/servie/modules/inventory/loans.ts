// Storage devices on loan.
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import type { Db } from "../../shared/db.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { getLocked } from "../../shared/lists.ts";
import { midSentence } from "../../shared/profile.ts";
import { isoSql, personSql, sendRows } from "../../shared/rows.ts";
import { sql, type Sql } from "../../shared/sql.ts";
import values from "../../contract/values.json" with { type: "json" };
import { ASSET, lockedAsset, recordMovement } from "./assets.ts";

const words = values.org_defaults;

interface Loan {
  id: number;
  asset_id: number;
  borrower: string;
  returned_at: string | null;
}

const loans = (where: Sql): Sql => sql`
  select json_build_object('id', l.id, 'asset', ${ASSET}, 'borrower', l.borrower, 'issued_by', ${personSql("u")},
    'issued_at', ${isoSql(sql`l.issued_at`)}, 'due_back', l.due_back, 'returned_at', ${isoSql(sql`l.returned_at`)})
  from storage_loans l join assets a on a.id = l.asset_id join warehouses w on w.id = a.warehouse_id join users u on u.id = l.issued_by_id
  where ${where} order by l.issued_at desc, l.id desc`;

const loanOut = (db: Db, id: number) => db.value(loans(sql`l.id = ${id}`));

export const loanRoutes: Routes = {
  "GET /api/inventory/loans": ({ db, query }) => sendRows(db, loans(query.open_only ? sql`l.returned_at is null` : sql`true`)),

  "POST /api/inventory/loans": async ({ db, user, body }) => {
    const asset = await lockedAsset(db, body.asset_id);
    if (!asset.is_storage_device) refuse(400, `Asset is not a ${midSentence(words.storage_title || words.storage_item)}`);
    if (await db.value(sql`select 1 from storage_loans where asset_id = ${asset.id} and returned_at is null`)) {
      refuse(409, `${words.storage_item} already on loan${words.on_loan_note}`);
    }
    const loan = await db.insert<Loan>("storage_loans", {
      asset_id: asset.id, borrower: body.borrower, issued_by_id: user.id, due_back: body.due_back,
    });
    await recordMovement(db, [asset.id], "loan_out", user.id, { to: body.borrower });
    await logAction(db, user.id, "issue_storage_loan", "loan", loan.id, { borrower: body.borrower });
    return ok(await loanOut(db, loan.id));
  },

  "POST /api/inventory/loans/{loan_id}/return": async ({ db, user, path }) => {
    const loan = await getLocked<Loan>(db, "storage_loans", path.loan_id, "Loan");
    if (loan.returned_at !== null) refuse(400, "Loan already returned");
    await db.run(sql`update storage_loans set returned_at = clock_timestamp() where id = ${loan.id}`);
    await recordMovement(db, [loan.asset_id], "loan_return", user.id, { from: loan.borrower });
    await logAction(db, user.id, "return_storage_loan", "loan", loan.id);
    return ok(await loanOut(db, loan.id));
  },
};
