// The kinds of row that the sample data adds, and every column that can point at one
// (backend/app/sample_data.py; a test compares the lists with the database's).

/** Table and key. */
export type Ref = readonly [table: string, key: string];

export const TABLES = [
  "users", "tasks", "assets", "storage_loans", "warehouse_keys", "key_issues", "stocktake_sessions", "huddles", "intake_requests",
  "leave_entries", "ticket_batches", "chat_questions", "survey_results", "sites", "warehouses", "networks", "asset_templates",
  "task_comments", "task_collaborators", "task_dependencies", "huddle_items", "huddle_minutes", "action_items", "stocktake_records",
];
export const keyOf = (table: string) => table === "sites" || table === "networks" ? "key" : "id";

/** Table, column, and the table it points at. A row that is part of another stays with it: `part`. */
export interface Pointer {
  from: string;
  column: string;
  to: string;
  /** The column it points at, where that is not the key. */
  by?: string;
  part?: true;
}

const pointers = (to: string, columns: string, more: Partial<Pointer> = {}): Pointer[] =>
  columns.split(" ").map((name) => {
    const [from, column] = name.split(".");
    return { from, column, to, ...more };
  });

export const POINTERS: readonly Pointer[] = [
  ...pointers("users", "teams.leader_id org_roles.lead_id org_role_members.user_id task_collaborators.user_id task_comments.author_id " +
    "tasks.owner_id audit_logs.actor_id storage_loans.issued_by_id stocktake_sessions.started_by_id huddles.created_by_id " +
    "action_items.assignee_id key_issues.issued_by_id ticket_batches.uploaded_by_id ticket_gap_acks.created_by_id " +
    "ticket_exclusions.created_by_id chat_questions.user_id leave_entries.user_id upload_keys.created_by_id"),
  ...pointers("tasks", "task_collaborators.task_id task_comments.task_id task_dependencies.task_id", { part: true }),
  ...pointers("tasks", "task_dependencies.depends_on_id huddle_items.task_id action_items.converted_task_id intake_requests.converted_task_id"),
  ...pointers("huddles", "huddle_items.huddle_id huddle_minutes.huddle_id action_items.huddle_id", { part: true }),
  ...pointers("stocktake_sessions", "stocktake_records.session_id", { part: true }),
  ...pointers("assets", "storage_loans.asset_id stocktake_records.asset_id"),
  ...pointers("asset_templates", "assets.template_id"),
  ...pointers("warehouses", "assets.warehouse_id stocktake_sessions.warehouse_id warehouse_keys.warehouse_id"),
  ...pointers("warehouse_keys", "key_issues.key_id"),
  // by name or key, without a reference in the database
  ...pointers("sites", "warehouses.building warehouse_keys.site", { by: "name" }),
  ...pointers("networks", "assets.network asset_templates.network"),
];

/** What a person calls a row of these tables; any other is its table's name. */
const THINGS: Record<string, string> = {
  storage_loans: "loan", warehouse_keys: "key", asset_templates: "template", task_dependencies: "linked task", task_comments: "comment",
  task_collaborators: "collaborator", huddle_items: "agenda item", huddle_minutes: "set of minutes", org_role_members: "role",
  org_roles: "role", leave_entries: "leave entry", stocktake_sessions: "stocktake", ticket_batches: "upload", audit_logs: "change",
};
export const thing = (table: string) => THINGS[table] ?? table.replace(/s$/, "").replaceAll("_", " ");
