// backend/app/routes/ticket_import.py. A file itself never comes here: the browser reads it and sends its
// rows (parts.ts).
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { knownSystem, systems } from "./match.ts";

export const ONLY_ROWS = "Servie takes the rows of a file and not the file. Reload the page and import it again.";

export const routes: Routes = {
  "GET /api/tickets/import/systems": () => Promise.resolve(ok(systems())),

  "POST /api/tickets/import/inspect": ({ body }) => {
    knownSystem(body.system);
    return refuse(415, ONLY_ROWS);
  },
};
