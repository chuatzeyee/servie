// Canonical Ticket Analyser API contract. Backend Pydantic schemas must match these shapes.
// Dates are 'YYYY-MM-DD'; datetimes are naive local ISO strings without a zone suffix.

export type Scope = '' | 'interaction' | 'incident'; // '' = all datasets
export type Dataset = 'interaction' | 'incident';
export type Compare = 'prev' | 'yoy' | 'none';
export type Noise = 'hide' | 'show';
export type Granularity = 'day' | 'week' | 'month';
export type LabelClass = 'demand' | 'fallback' | 'context';
export type Kind = 'Issue' | 'Enquiry';
export type LabelSource = 'rule' | 'ai' | 'manual';

export interface TicketFilters {
  topic?: string;
  family?: string;
  application?: string;
  team?: string;
  kind?: Kind | '';
  department?: string;
  state?: string;
  priority?: string;
}

export interface PeriodQuery {
  scope: Scope;
  date_from: string; // '' = open-ended
  date_to: string;
  /** 'hide' drops alerts and unclassified tickets server-side (rows, facets, export); omitted = show. */
  noise?: Noise;
}

export interface InsightQuery extends PeriodQuery, TicketFilters {
  compare: Compare;
  noise: Noise;
}

export interface FacetRow {
  label: string;
  count: number;
}

export interface Gap {
  dataset: Dataset;
  from: string;
  to: string;
  acknowledged: boolean;
  reason: string;
  ack_id: number | null;
}

export interface Period {
  date_from: string | null; // resolved bounds; open-ended queries resolve to the data bounds
  date_to: string | null;
  label: string; // 'Week 28, 6-12 Jul 2026' | 'Jul 2026' | 'Jan to Jul 2026' | '3 Jan to 31 Jul 2026' | 'All time'
  days: number;
  granularity: Granularity; // day <= 31 days, week <= 183 days, else month
  compare: Compare;
  prev_from: string | null;
  prev_to: string | null;
  data_through: Record<Dataset, string | null>; // last opened date per dataset
  partial: boolean; // period extends past data_through for the selected scope
  gaps: Gap[]; // coverage gaps overlapping the period
}

export interface Totals {
  total: number;
  issues: number;
  enquiries: number;
  by_dataset: Record<Dataset, number>;
  by_class: Record<LabelClass, number>; // counts every ticket, hidden ones included
  hidden: number; // alerts and facilities left out of total (noise = hide); total + hidden = every ticket
  open: number; // state not closed/resolved/canceled, as of the last upload
}

export interface Normal {
  p10: number;
  median: number;
  p90: number;
  status: 'below' | 'within' | 'above';
  weeks: number; // number of history weeks used
}

export interface InsightTotals extends Totals {
  prev: Totals | null; // null when compare = 'none'
  prev_from: string | null; // the window actually compared (shortened when the data ends early)
  prev_to: string | null;
  delta: { total: number | null; issues: number | null; enquiries: number | null }; // count change
  delta_pct: { total: number | null; issues: number | null; enquiries: number | null }; // null below the minimum base
  normal: Normal | null; // only for single Mon–Sun week periods with >= 8 weeks of history
  compared: number | null; // the period's tickets the change compares: through compared_to when the data stops inside it
  compared_to: string | null; // the last day compared, when the data stops inside the period
}

export interface SeriesPoint {
  key: string; // bucket start: 'YYYY-MM-DD' (day/week) or 'YYYY-MM' (month)
  label: string; // 'Mon 6' | '6 Jul' | 'Jul 26'
  total: number;
  issues: number;
  enquiries: number;
  prev: number | null; // aligned comparison bucket
  partial: boolean; // bucket not fully inside the period or the data coverage
  gap: boolean; // bucket overlaps a coverage gap
  median_resolution_hours: number | null;
}

export interface SparkPoint {
  key: string; // Monday of the week
  total: number;
  issues: number;
  enquiries: number;
}

export interface RankRow {
  label: string;
  count: number;
  prev: number | null;
  delta: number | null;
  delta_pct: number | null;
  issues: number;
  enquiries: number;
  share: number; // % of period total, 1 decimal
  cls: LabelClass;
  family?: string; // topics only
  new: boolean; // count >= 3 and nothing in the comparison period
}

export interface TopicSeries {
  label: string;
  points: number[]; // aligned with Insight.series
}

export interface Heatmap {
  cells: number[][]; // [7][24], Monday first, hour 0-23
  max: number;
}

export interface Resolution {
  count: number;
  median_hours: number;
  p90_hours: number;
  within: { '1d': number; '3d': number; '5d': number }; // % of resolved tickets
  by_priority: { label: string; count: number; median_hours: number }[];
  by_topic: { label: string; count: number; median_hours: number }[]; // top 8 by count
}

export type FindingKind =
  | 'stale'
  | 'normal'
  | 'volume'
  | 'riser'
  | 'faller'
  | 'new'
  | 'busiest_day'
  | 'concentration'
  | 'quality';

export interface Finding {
  id: string;
  kind: FindingKind;
  severity: 'info' | 'notable' | 'warn';
  text: string;
  filter: TicketFilters | null; // click-through into Explore
}

export interface Quality {
  fallback: number;
  fallback_pct: number;
  context: number;
  ai_labelled: number;
  manual: number;
  unclassified: number;
}

export interface Insight {
  period: Period;
  totals: InsightTotals;
  series: SeriesPoint[];
  spark: SparkPoint[]; // trailing 8 weeks ending with the week containing date_to
  topics: RankRow[]; // <= 50 each, count desc; noise=hide drops fallback/context rows
  families: RankRow[];
  applications: RankRow[];
  teams: RankRow[];
  departments: RankRow[];
  priorities: RankRow[];
  topic_series: TopicSeries[]; // top 8 demand topics
  heatmap: Heatmap;
  resolution: Resolution | null; // null when the period has no resolved/closed timestamps
  repeat: { share: number; tickets: number; callers: number }; // caller's 3rd+ ticket within 30 days
  findings: Finding[]; // <= 5, most significant first
  quality: Quality;
  service: ServiceQuality;
}

/** A rate for management, null on fewer than 5 tickets or answers. */
export interface ServiceRate {
  pct: number | null;
  prev_pct: number | null;
  count: number; // the tickets the rate is of
}

export interface ServiceQuality {
  walkups_helped: ServiceRate; // closed complete of the walk-ups that ended
  resolved_3d: ServiceRate & { untimed: number }; // of incidents with a resolve time; untimed: finished without one
  csat: {
    pct: number | null; // mean answer on a 0-100 scale
    prev_pct: number | null;
    responses: number;
    prev_responses: number;
    questions: { label: string; responses: number; pct: number | null }[]; // top 5 by responses
  };
  series: ServicePoint[]; // aligned with Insight.series
}

export interface ServicePoint {
  key: string;
  walkups_helped_pct: number | null;
  resolved_3d_pct: number | null;
  csat_pct: number | null;
  csat_responses: number;
}

/** A whole month the Send to SVCLand bookmark should export again (GET /tickets/backfill). */
export interface BackfillJob {
  dataset: Dataset | 'survey';
  table: string;
  month: string; // YYYY-MM
  from: string; // YYYY-MM-DD
  to: string; // YYYY-MM-DD, exclusive
}

export interface BackfillPlan {
  jobs: BackfillJob[];
  left: number; // months still to export, these included
}

export interface Facets {
  topics: FacetRow[];
  families: FacetRow[];
  applications: FacetRow[];
  teams: FacetRow[];
  departments: FacetRow[];
  states: FacetRow[];
  priorities: FacetRow[];
  kinds: FacetRow[];
}

export interface TicketRow {
  id: number;
  number: string;
  dataset: Dataset;
  opened: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  resolution_hours: number | null;
  caller: string;
  department: string;
  incident_type: string;
  category: string;
  subcategory: string;
  description: string;
  state: string;
  priority: string;
  assignment_group: string;
  team: string;
  assigned_to: string;
  location: string;
  kind: Kind;
  topic: string;
  family: string;
  application: string;
  label_source: LabelSource;
}

export type RowSort = '-opened' | 'opened' | 'number' | 'topic' | '-resolution';

export interface RowQuery extends PeriodQuery, TicketFilters {
  q: string;
  sort: RowSort;
  page: number;
  limit: number; // <= 200
}

export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  limit: number;
}

export interface RuleRef {
  id: number | null; // null for shipped rules evaluated outside the DB (rules/test)
  kind: 'topic' | 'app';
  pattern: string;
  label: string;
  priority: number;
}

export interface Explain {
  kind: {
    value: Kind;
    source: 'issue-words' | 'enquiry-words' | 'incident-type' | 'request-words' | 'default' | 'monitoring-alert';
  };
  topic: {
    value: string;
    source:
      | 'rule'
      | 'app-implies-software'
      | 'facilities-category'
      | 'category-fallback'
      | 'kind-fallback'
      | 'no-description'
      | 'monitoring-alert'
      | 'ai'
      | 'manual';
    rule: RuleRef | null;
  };
  application: {
    value: string;
    source: 'rule' | 'install-phrase' | 'unspecified' | 'none' | 'ai' | 'manual';
    rule: RuleRef | null;
  };
}

export interface SourceDataset {
  dataset: Dataset;
  first: string | null;
  last: string | null;
  rows: number; // live rows after de-duplication
  gaps: Gap[];
  missing_since: string | null;
  stale_days: number | null;
  last_upload_at: string | null;
}

export interface SourceBatch {
  id: number;
  filename: string;
  dataset: Dataset;
  row_count: number;
  live_rows: number; // rows still current after later uploads superseded duplicates
  first_opened: string | null;
  last_opened: string | null;
  uploaded_by: { id: number; full_name: string } | null;
  created_at: string;
}

export interface Sources {
  datasets: SourceDataset[];
  batches: SourceBatch[];
}

export interface UploadReceipt {
  dataset: Dataset | 'survey';
  rows: number;
  new: number;
  updated: number;
  first_opened: string | null;
  last_opened: string | null;
  ignored_columns: string[];
  unparsed_dates: number;
  unclassified: number; // rows that landed on a fallback label
  has_resolution: boolean;
  has_priority: boolean;
  has_notes: boolean; // a Resolution notes column, which IT help answers from
  month: string | null; // YYYY-MM when the file was a whole-month backfill export
  skipped_rows?: number; // of an import with a match: rows without a ticket number
}

// ---- imports from any system ----

export interface ImportSystem {
  key: string;
  name: string;
  logo: string | null; // a file in public/systems
}

export type TicketField =
  | 'number' | 'description' | 'opened' | 'resolved_at' | 'closed_at' | 'state' | 'priority' | 'incident_type' | 'category'
  | 'subcategory' | 'caller' | 'department' | 'location' | 'assignment_group' | 'assigned_to' | 'resolution_notes' | 'close_code';

/** Day first, month first, or no order needed. */
export type DateOrder = 'dmy' | 'mdy' | 'iso';

/** How a column's dates read, over every row of the file. */
export interface DateCounts {
  day_first: number;
  month_first: number;
  either: number;
  clear: number;
  unreadable: number;
}

/** What a file holds and the match proposed for it; nothing is saved yet. */
export interface ImportPreview {
  headers: string[];
  matches: Partial<Record<TicketField, string>>;
  sample: string[][]; // the first rows, a cell per header
  rows: number;
  dates: Record<string, DateCounts>; // by header, for every column that is not empty
  date_order: DateOrder | 'ambiguous';
  dataset: Dataset;
  remembered: boolean; // the match is the one confirmed last time
  remembered_order: 'dmy' | 'mdy' | null;
  other_sheets: string[]; // sheets with other headers, which are not read
}

export interface ImportMatch {
  mapping: Partial<Record<TicketField, string>>;
  date_order: DateOrder | null; // null: nothing to answer
  dataset: Dataset;
}

export interface UploadResult {
  id: number | null; // null for survey answers, which have no batch
  filename: string;
  dataset: Dataset | 'survey';
  row_count: number;
  created_at: string | null;
  receipt: UploadReceipt;
}

export interface GapAckIn {
  dataset: Dataset;
  date_from: string;
  date_to: string;
  reason: string;
}

export interface Rule {
  id: number;
  kind: 'topic' | 'app';
  pattern: string;
  label: string;
  priority: number;
  enabled: boolean;
  shipped: boolean; // matches a shipped default by (kind, pattern): disable-only
}

export interface RuleIn {
  kind: 'topic' | 'app';
  pattern: string;
  label: string;
  priority: number;
  enabled: boolean;
}

export interface Move {
  from: string;
  to: string;
  count: number;
}

export interface RulePreview {
  scanned: number; // rows evaluated (deduped, last `days` days)
  matches: number; // rows the pattern matches
  changes: number; // rows whose label would change
  moves: Move[]; // top 10
  samples: { number: string; opened: string | null; description: string; from: string; to: string }[];
  left?: number; // older tickets that there was no time to look at (Servie)
}

export interface RuleTest {
  kind: Kind;
  topic: string;
  application: string;
  trace: Explain;
}

export interface ReclassifyResult {
  reclassified: number;
  changed: number;
  preserved: number; // AI/manual labels left untouched
  moves: Move[];
}

export interface QualityReport {
  fallback_by_label: FacetRow[];
  repeated: { text: string; count: number }[]; // repeated descriptions among fallback rows: rule candidates
  ai_candidates: number;
}

export interface ReportDataset {
  dataset: Dataset;
  label: string; // the organisation's own name for the dataset
  total: number;
  prev: number;
  delta_pct: number | null;
  topics: { label: string; count: number; teams: FacetRow[] }[]; // top 6 demand topics
  context: FacetRow[];
  more_topics: number;
  more_tickets: number;
}

export interface Report {
  period: { date_from: string; date_to: string; label: string; prev_from: string; prev_to: string };
  total: number;
  prev_total: number;
  delta_pct: number | null;
  datasets: ReportDataset[];
  teams: FacetRow[];
  email: { subject: string; body: string };
}

export interface Analysis {
  analysis: string; // markdown
  provider: string; // the provider that actually produced the text
  generated_at: string;
}
