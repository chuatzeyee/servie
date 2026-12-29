// backend/app/routes/ticket_reports.py
import type { Routes } from "../../shared/context.ts";
import { ok } from "../../shared/errors.ts";
import { pictureName } from "../../shared/profile.ts";
import { settings } from "../../shared/settings.ts";
import { readQuery, readReport, readTickets } from "./report.ts";

export const routes: Routes = {
  "GET /api/tickets/report": async ({ db, query }) => ok(await readReport(db, await readQuery(db, query))),

  // The self-hosted server sends the picture itself. Drawing one is more than a function may compute, so
  // the page draws it from this (hosted/summary-picture).
  "GET /api/tickets/mobile-summary": async ({ db, query }) => {
    const q = await readQuery(db, query);
    const { email: _, ...report } = await readTickets(db, q);
    const s = await settings(db);
    return ok({ report, teams: q.teams, short_name: s.short_name, file_name: `${pictureName(s)}_${q.span.join("_")}.png` });
  },

  "GET /api/tickets/weekly-email": async ({ db, query }) => ok((await readTickets(db, await readQuery(db, query))).email),
};
