import { AppSettings } from '../../../core/models';

/** The settings that are one line of text. */
export type TextKey =
  | 'org_name' | 'short_name' | 'division' | 'banner'
  | 'ticket_system_url' | 'ticket_system_name' | 'storage_label' | 'weekly_label' | 'weekly_recipient';
/** The two names in `dataset_labels`, which the server takes together. */
export type DatasetKey = keyof AppSettings['dataset_labels'];
export type LineKey = TextKey | DatasetKey;
/** What the save bar counts: each field as it is on the page. */
export type FieldKey =
  | LineKey | 'timezone' | 'fy_start_month' | 'email_domains' | 'approval_required' | 'session_hours' | 'default_profile_id';

export interface LineField {
  readonly key: LineKey;
  readonly label: string;
  /** What it does, in plain words. */
  readonly help: string;
  readonly max: number;
  readonly required?: boolean;
  /** The app's own word, offered when another one is in use. */
  readonly standard?: string;
  readonly placeholder?: string;
}

export const DATASET_KEYS: readonly DatasetKey[] = ['interaction', 'incident'];
export const isDataset = (key: string): key is DatasetKey => (DATASET_KEYS as readonly string[]).includes(key);

/** Every field's name, for the save bar and the history. */
export const FIELD_NAMES: Readonly<Record<FieldKey, string>> = {
  org_name: 'Organisation name',
  short_name: 'IT team name',
  division: 'Division',
  banner: 'Banner',
  timezone: 'Time zone',
  fy_start_month: 'Financial year',
  interaction: 'Name for walk-ups',
  incident: 'Name for incidents',
  storage_label: 'Name for storage devices',
  weekly_label: 'Weekly update title',
  weekly_recipient: 'Weekly update recipient',
  ticket_system_name: 'Ticket system name',
  ticket_system_url: 'Ticket system address',
  email_domains: 'Allowed email domains',
  approval_required: 'Approval of new accounts',
  session_hours: 'Session length',
  default_profile_id: 'Default profile',
};

/** These may not be empty; the servers say the same. */
export const REQUIRED: ReadonlySet<string> = new Set<LineKey>([
  'org_name', 'short_name', 'interaction', 'incident', 'storage_label', 'weekly_label',
]);
export const MIN_HOURS = 1;
export const MAX_HOURS = 168;

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;
