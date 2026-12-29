// What the export of an organisation holds. Every table of the schema servie with an org_id is in one of
// the two lists below, or a test fails: a new table needs one line here.

export interface Exported {
  /** The columns of the primary key after org_id. */
  key: readonly string[];
  /** Columns that are left out. */
  without?: readonly string[];
  /** Rows in one part at most, for tables with long texts. */
  rows?: number;
}
const ROWS = 1000;
export const rowsOf = ({ rows = ROWS }: Exported) => rows;

const byId = { key: ["id"] };

export const EXPORTED: Record<string, Exported> = {
  access_profiles: byId,
  action_items: byId,
  app_settings: { key: ["key"] },
  asset_movements: byId,
  asset_templates: byId,
  assets: byId,
  audit_logs: byId,
  chat_questions: byId,
  huddle_items: byId,
  huddle_minutes: { key: ["id"], rows: 20 },
  huddles: byId,
  import_mappings: { key: ["system", "header_hash"] },
  intake_requests: byId,
  job_titles: byId,
  kb_articles: { key: ["number"], rows: 100 },
  key_issues: byId,
  leave_entries: byId,
  networks: { key: ["key"] },
  notifications: byId,
  org_logo: { key: ["id"], rows: 1 },
  org_role_members: { key: ["role_id", "user_id"] },
  org_roles: byId,
  profile_grants: { key: ["profile_id", "module"] },
  sites: { key: ["key"] },
  stocktake_records: byId,
  stocktake_sessions: byId,
  storage_loans: byId,
  survey_results: byId,
  task_categories: { key: ["key"] },
  task_checklist_items: byId,
  task_collaborators: byId,
  task_comments: byId,
  task_dependencies: byId,
  task_milestones: byId,
  task_tags: byId,
  tasks: byId,
  teams: byId,
  ticket_backfills: { key: ["dataset", "month"] },
  ticket_batches: byId,
  ticket_exclusions: { key: ["topic"] },
  ticket_gap_acks: byId,
  ticket_people: { key: ["uin"] },
  ticket_rows: { key: ["id"], rows: 500 },
  ticket_rules: byId,
  user_overrides: { key: ["user_id", "module"] },
  users: { key: ["id"], without: ["password_hash", "token_version"] },
  warehouse_keys: byId,
  warehouses: byId,
};

/** What an administrator is not given, and why. Tables with one row for an organisation, such as ticket_secrets,
 * are in neither list and never given: with that secret a guessed name could be tried. */
export const KEPT_BACK: Record<string, string> = {
  ai_calls: "the service's own count of calls to the AI service",
  addresses: "the export's first answer has the address",
  app_meta: "marks of the service's own, such as which lists were filled",
  kb_import_parts: "an import of articles that is not finished",
  memberships: "Google's numbers for people's accounts",
  sample_rows: "which rows are sample data",
  search_passages: "the words of kb_articles and ticket_rows, for the search",
  ticket_answers: "figures that are computed again from the tickets",
  ticket_import_parts: "an import of tickets that is not finished",
  ticket_imports: "the same",
  upload_keys: "not used in the hosted edition",
  usage_days: "the service's own count of calls",
};
