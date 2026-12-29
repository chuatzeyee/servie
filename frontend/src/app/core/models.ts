import type { OptionalModule } from '../layout/optional.nav';

export type Role = 'admin' | 'manager' | 'engineer' | 'assistant';
export type UserStatus = 'pending' | 'active' | 'disabled';
export type TaskStatus = 'backlog' | 'in_progress' | 'blocked' | 'done';
export type Priority = 'low' | 'normal' | 'high' | 'urgent';
export type Recurrence = 'none' | 'weekly' | 'monthly' | 'quarterly';
/** The design system's named tints: `--green`, `--green-tint`, `.stamp-green`, and so on. */
export type NetworkColour = 'green' | 'amber' | 'red';

/** Assets and templates hold `key`, which never changes; people see `name`. */
export interface Network {
  key: string;
  name: string;
  colour: NetworkColour;
  classification: string;
  sort: number;
}

/** Rooms and keys hold `name`; `key` never changes. */
export interface Site {
  key: string;
  name: string;
  sort: number;
}

/** Tasks hold `key`, which never changes; people see `name`. */
export interface TaskCategory {
  key: string;
  name: string;
  sort: number;
}

/** `GET /api/reference`: the lists edited in Admin, each in its order. */
export interface Reference {
  networks: Network[];
  sites: Site[];
  categories: TaskCategory[];
}
export type AssetType =
  | 'desktop'
  | 'laptop'
  | 'monitor'
  | 'printer'
  | 'storage'
  | 'peripheral'
  | 'other';
export type Stage =
  | 'new'
  | 'imaging'
  | 'ready'
  | 'deployed'
  | 'repair'
  | 'returned'
  | 'written_off';
export type HuddleStatus = 'draft' | 'live' | 'ended';

export interface Envelope<T> {
  success: boolean;
  data: T;
  error: string | null;
}

export interface Position {
  kind: 'leader' | 'lead' | 'member';
  team_id: number;
  team: string;
  role_id: number | null;
  role: string | null;
}

/** The keys of access.py's MODULES. */
export type ModuleKey =
  | 'home'
  | 'tickets'
  | 'ask'
  | 'tasks'
  | 'workload'
  | 'inventory'
  | 'stocktake'
  | 'huddles'
  | 'leave'
  | 'requests'
  | 'admin'
  | OptionalModule;

/** Cumulative: hidden < view < edit < manage. */
export type AccessLevel = 'hidden' | 'view' | 'edit' | 'manage';
export type AccessScope = 'own' | 'roles' | 'teams' | 'everyone';

export interface AccessGrant {
  level: AccessLevel;
  scope: AccessScope | null;
}

export type AccessMap = Partial<Record<ModuleKey, AccessGrant>>;

export interface User {
  id: number;
  email: string;
  full_name: string;
  role: Role;
  title: string;
  status: UserStatus;
  job_title_id?: number | null;
  /** The job title's name -- what the app shows for a person (never the legacy `role`). */
  job_title?: string | null;
  profile_id?: number | null;
  positions?: Position[];
  /** Whether this person has any per-module override on top of their profile. */
  has_overrides?: boolean;
  /** Missing on a user restored from storage before this map existed: treat as no access. */
  access?: AccessMap;
  /** Missing, as `access` is, on a user stored before it existed. */
  words?: PageWords;
  ticket_system?: TicketSystem;
}

/** The organisation's own names for things, as the pages use them (backend `org_profile.page_words`). */
export interface PageWords {
  dataset_labels: { interaction: string; incident: string };
  /** The list of storage device loans, and one device: 'Storage device'. */
  storage_label: string;
  storage_item: string;
  /** Under the form that adds an asset; empty for none. */
  storage_note: string;
  /** The tooltip on a device's mark in the list; empty for none. */
  storage_title: string;
  /** Over the weekly report's e-mail, and beside its datasets. */
  weekly_heading: string;
  weekly_note: string;
  /** Which exports the upload box takes. */
  uploads: string;
  /** How the ticket summary's file name begins. */
  picture_name: string;
  /** Why a ticket is an alert, or not for IT. */
  alerts_reason: string;
  facilities_reason: string;
  /** Whom to ask for access: 'an administrator'. */
  access_contact: string;
  /** Of the speech that is written down; empty for the browser's. */
  speech_language: string;
  /** The setting that the upload job reads its key from; empty when it has no name. */
  upload_key_setting: string;
  /** The grey text in empty fields. */
  example_asset: string;
  example_next_asset: string;
  example_key: string;
  example_key_code: string;
  example_key_holder: string;
  example_task: string;
  example_blocker: string;
  example_people: string;
  /** A ticket topic that is no incident or problem. */
  example_excluded_topic: string;
  example_key_notes: string;
  example_approval: string;
  /** After "No loans recorded." and, for a person without tasks, after "Nothing open."; empty for none. */
  loan_rule: string;
  free_note: string;
  /** Who leads a role in a team: 'Lead'. */
  lead_label: string;
  /** The colour of a category on a task's card, by the category's key. */
  category_tones: Record<string, 'green' | 'amber' | 'duty'>;
  /** Beside the advice to save the Send to SVCLand bookmark again; empty for none. */
  bookmark_note: string;
  /** What IT help begins with, in the order of its topics. */
  questions: string[];
}

/** Where the organisation's tickets come from (backend `org_profile.ticket_system`). */
export interface TicketSystem {
  name: string; // may be empty
  url: string; // empty: no links back to it
  direct_upload: boolean;
  /** ServiceNow's field for a ticket's type, where the instance has one of its own. */
  incident_type_field?: string;
}

export interface JobTitle {
  id: number;
  name: string;
  sort: number;
}

export interface OrgRole {
  id: number;
  name: string;
  lead_id: number | null;
  member_ids: number[];
  /** Present when a role is fetched/mutated directly; absent on roles nested under OrgTeam. */
  team_id?: number;
}

export interface OrgTeam {
  id: number;
  name: string;
  leader_id: number | null;
  roles: OrgRole[];
}

export interface Org {
  titles: JobTitle[];
  teams: OrgTeam[];
}

/** `GET/PATCH /api/settings` payload -- the Admin-editable app settings
 * (`app.app_settings.SETTINGS_KEYS`); never includes a secret. */
export interface AppSettings {
  org_name: string;
  short_name: string;
  division: string;
  timezone: string;
  fy_start_month: number;
  banner: string;
  email_domains: string[];
  ticket_system_url: string;
  ticket_system_name: string;
  dataset_labels: { interaction: string; incident: string };
  storage_label: string;
  weekly_recipient: string;
  weekly_label: string;
  approval_required: boolean;
  session_hours: number;
  default_profile_id: number | null;
  modules_off: ModuleKey[];
  /** Read only: the logo shown was uploaded here, so it can be removed. */
  logo_uploaded: boolean;
  /** Read only: whether approval of new joiners can be switched off here. */
  approval_optional: boolean;
}

/** `GET /api/access/modules` row. */
export interface AccessModuleDef {
  key: ModuleKey;
  label: string;
  scoped: boolean;
}

/** A profile's grants, by module -- always present for every `ModuleKey`. */
export type ProfileGrants = Record<ModuleKey, AccessGrant>;

/** `GET/POST/PATCH /api/access/profiles[...]` row. */
export interface AccessProfileSummary {
  id: number;
  name: string;
  user_count: number;
  grants: ProfileGrants;
}

/** A per-module override field: `null` means "inherit from the profile". */
export interface OverrideField {
  level: AccessLevel | null;
  scope: AccessScope | null;
}

export type UserOverrides = Partial<Record<ModuleKey, OverrideField>>;

/** `GET /api/access/users/{id}` and the PUT variants that return the same shape. */
export interface UserAccess {
  profile_id: number | null;
  overrides: UserOverrides;
  effective: AccessMap;
}

export type HistoryKind = 'org' | 'profile' | 'override' | 'user' | 'setting' | 'view_as';

export interface HistoryActor {
  id: number;
  full_name: string;
}

/** `GET /api/access/history` row. `detail` is parsed JSON, usually `{before, after}`
 * (either may be `null`), but the shape of `before`/`after` depends on `entity_type`. */
export interface HistoryRow {
  id: number;
  at: string;
  actor: HistoryActor | null;
  action: string;
  kind: HistoryKind;
  entity_type: string;
  entity_id: number | null;
  detail: Record<string, unknown>;
}

export interface ChecklistItem {
  id?: number;
  text: string;
  done: boolean;
  position?: number;
}

export interface Milestone {
  id?: number;
  label: string;
  due_date: string | null;
  done: boolean;
}

export interface Comment {
  id: number;
  author: User;
  body: string;
  created_at: string;
}

export interface Task {
  id: number;
  title: string;
  description: string;
  category: string; // a TaskCategory's key, or empty
  status: TaskStatus;
  priority: Priority;
  start_date: string | null;
  end_date: string | null;
  owner: User;
  approval_needed: string;
  approval_due: string | null;
  blocked_on: string;
  support_needed: string;
  accesses_needed: string;
  external_stakeholders: string;
  raise_at_huddle: boolean;
  recurring: Recurrence;
  created_at: string;
  updated_at: string;
  collaborators: User[];
  tags: string[];
  checklist: ChecklistItem[];
  milestones: Milestone[];
  comments: Comment[];
}

export interface Warehouse {
  id: number;
  name: string;
  building: string;
  room: string;
  note: string;
}

export interface AssetTemplate {
  id: number;
  name: string;
  network: string;
  asset_type: AssetType;
  model: string;
  os: string;
  notes: string;
  is_project_template: boolean;
  project_name: string;
}

export interface Asset {
  id: number;
  inventory_number: string;
  serial_number: string;
  asset_type: AssetType;
  model: string;
  os: string;
  network: string;
  stage: Stage;
  warehouse: Warehouse;
  template_id: number | null;
  assigned_to: string;
  is_storage_device: boolean;
  barcode: string;
  rfid_tag: string;
  notes: string;
  updated_at: string;
}

export interface StorageLoan {
  id: number;
  asset: Asset;
  borrower: string;
  issued_by: User;
  issued_at: string;
  due_back: string | null;
  returned_at: string | null;
}

export interface StocktakeSession {
  id: number;
  warehouse: Warehouse;
  quarter: string;
  started_at: string;
  closed_at: string | null;
}

export interface SightResult {
  matched: boolean;
  asset: Asset | null;
  already_sighted: boolean;
  candidates: Asset[];
}

export interface Variance {
  sighted: Asset[];
  missing: Asset[];
  total_expected: number;
  total_sighted: number;
}

export interface HuddleItem {
  id: number;
  position: number;
  source: 'shortlist' | 'auto' | 'adhoc';
  task_id: number | null;
  title: string;
  notes: string;
  task: Task | null;
}

export interface Huddle {
  id: number;
  title: string;
  scheduled_for: string | null;
  status: HuddleStatus;
  created_by_id: number;
  items: HuddleItem[];
}

export interface Minutes {
  id: number;
  huddle_id: number;
  raw_transcript: string;
  cleaned_minutes: string;
  model_used: string;
  created_at: string;
}

export interface ActionItem {
  id: number;
  huddle_id: number;
  text: string;
  assignee: User | null;
  converted_task_id: number | null;
}

export interface Dashboard {
  my_tasks: Task[];
  overdue: Task[];
  blocked: Task[];
  needs_support: Task[];
  upcoming_approvals: Task[];
  status_counts: Record<string, number>;
  open_storage_loans: number;
  asset_count: number;
}

export const STAGE_LABELS: Record<Stage, string> = {
  new: 'New',
  imaging: 'OS Imaging',
  ready: 'Ready to Deploy',
  deployed: 'Deployed',
  repair: 'Being Repaired',
  returned: 'Returned',
  written_off: 'Written Off',
};

export const STAGE_ORDER: Stage[] = [
  'new',
  'imaging',
  'ready',
  'deployed',
  'repair',
  'returned',
  'written_off',
];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  backlog: 'Backlog',
  in_progress: 'In Progress',
  blocked: 'Blocked',
  done: 'Done',
};
