// backend/app/routes/access.py
import { accessOf, MODULES, SCOPED } from "../../shared/access.ts";
import { logAction } from "../../shared/audit.ts";
import type { Routes } from "../../shared/context.ts";
import { ok, refuse } from "../../shared/errors.ts";
import { viewAsToken } from "../../shared/token.ts";
import type { Module } from "../../contract/types.ts";
import { ownPage, personOf } from "../users/out.ts";
import { history } from "./history.ts";
import { peopleRoutes } from "./people.ts";
import { profileRoutes } from "./profiles.ts";

/** The labels of the app's own navigation. */
const LABELS: Record<Module, string> = {
  home: "Home",
  tickets: "Tickets",
  ask: "IT help",
  tasks: "Tasks (Board, Timeline, Table)",
  workload: "Workload",
  inventory: "Inventory",
  stocktake: "Stocktake",
  huddles: "Huddles",
  leave: "Leave",
  requests: "Requests",
  admin: "Admin",
};

const viewed = ({ id, full_name }: { id: number; full_name: string }) => ({ before: null, after: { target_id: id, target_name: full_name } });

export const routes: Routes = {
  ...profileRoutes,
  ...peopleRoutes,

  "GET /api/access/modules": () => Promise.resolve(ok(MODULES.map((key) => ({ key, label: LABELS[key], scoped: SCOPED.has(key) })))),

  /** Sent with the administrator's own token when they stop. There is nothing to end but the record. */
  "POST /api/access/view-as/end": async ({ db, user, body }) => {
    const target = await personOf(db, body.target_id);
    await logAction(db, user.id, "view_as_end", "user", target.id, viewed(target));
    return ok();
  },

  /** The token is bound to this organisation, this administrator and this sign-in (shared/enter.ts checks
   * all three on every request), reads only, and ends after 30 minutes. */
  "POST /api/access/view-as/{user_id}": async ({ db, user, caller, path }) => {
    const target = await personOf(db, path.user_id);
    if (target.id === user.id) refuse(400, "You can't view as yourself.");
    if (target.status !== "active") refuse(400, "Can't view as an inactive user.");
    const { account, session } = caller;
    const token = await viewAsToken({ account, session, org: user.org_id, viewer: user.id, target: target.id });
    const page = await ownPage(db, target.id, await accessOf(db, target));
    await logAction(db, user.id, "view_as_start", "user", target.id, viewed(target));
    return ok({ access_token: token, user: page });
  },

  "GET /api/access/history": async ({ db, query }) => ok(await history(db, query)),
};
