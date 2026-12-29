// Every module, in one list. A folder's name is the name of its file in backend/app/routes, and each
// has a routes.ts: port an endpoint by adding it there, and nothing here changes.
import type { Routes } from "./shared/context.ts";
import { routes as access } from "./modules/access/routes.ts";
import { routes as activity } from "./modules/activity/routes.ts";
import { routes as chatbot } from "./modules/chatbot/routes.ts";
import { routes as dashboard } from "./modules/dashboard/routes.ts";
import { routes as huddles } from "./modules/huddles/routes.ts";
import { routes as intake } from "./modules/intake/routes.ts";
import { routes as inventory } from "./modules/inventory/routes.ts";
import { routes as keys } from "./modules/keys/routes.ts";
import { routes as leave } from "./modules/leave/routes.ts";
import { routes as main } from "./modules/main/routes.ts";
import { routes as notifications } from "./modules/notifications/routes.ts";
import { routes as org } from "./modules/org/routes.ts";
import { routes as profile } from "./modules/profile/routes.ts";
import { routes as reference } from "./modules/reference/routes.ts";
import { routes as settings } from "./modules/settings/routes.ts";
import { routes as setup } from "./modules/setup/routes.ts";
import { routes as stocktake } from "./modules/stocktake/routes.ts";
import { routes as tasks } from "./modules/tasks/routes.ts";
import { routes as ticket_exclusions } from "./modules/ticket_exclusions/routes.ts";
import { routes as ticket_import } from "./modules/ticket_import/routes.ts";
import { routes as ticket_insight } from "./modules/ticket_insight/routes.ts";
import { routes as ticket_reports } from "./modules/ticket_reports/routes.ts";
import { routes as ticket_rules } from "./modules/ticket_rules/routes.ts";
import { routes as tickets } from "./modules/tickets/routes.ts";
import { routes as users } from "./modules/users/routes.ts";
import { routes as workload } from "./modules/workload/routes.ts";

export const modules: readonly Routes[] = [
  access,
  activity,
  chatbot,
  dashboard,
  huddles,
  intake,
  inventory,
  keys,
  leave,
  main,
  notifications,
  org,
  profile,
  reference,
  settings,
  setup,
  stocktake,
  tasks,
  ticket_exclusions,
  ticket_import,
  ticket_insight,
  ticket_reports,
  ticket_rules,
  tickets,
  users,
  workload,
];
