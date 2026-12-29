// One-click import from ServiceNow, with no ServiceNow admin: a bookmark that runs in the user's
// signed-in ServiceNow tab, exports what changed since SVCLand's last upload (the same Excel
// export as the list's own menu), and hands the files to SVCLand's import page through
// postMessage. That page uploads them with the user's own SVCLand sign-in. No credentials are
// stored anywhere and no server talks to ServiceNow.
import { Sources } from '../models';
import { dayIn } from '../state/period';

export const IMPORT_PATH = '/import/servicenow';
export const MAX_FILE_BYTES = 30 * 1024 * 1024; // SVCLand's upload limit
const LOOKBACK_DAYS = 14; // when nothing has been uploaded yet
const MAX_DAYS = 60;

/** One ServiceNow export: its table, fields (internal names; labels become the Excel headers), the date
 * a whole-month export is cut by, a fixed filter, and whether a refusal may be skipped. */
export interface ExportSource {
  table: string;
  fields: string;
  by: string;
  filter?: string;
  optional?: boolean;
}

/** What the bookmark exports, by SVCLand dataset. */
export const SOURCES: Readonly<Record<string, ExportSource>> = {
  incident: {
    table: 'incident',
    by: 'opened_at',
    fields:
      'number,opened_at,short_description,description,caller_id,caller_id.department,category,' +
      'subcategory,state,assignment_group,assigned_to,location,priority,resolved_at,closed_at,close_code,close_notes',
  },
  interaction: {
    table: 'interaction',
    by: 'opened_at',
    fields: 'number,opened_at,opened_for,short_description,state,assignment_group,assigned_to,location,type,closed_at',
  },
  // satisfaction survey answers; a user without survey read access still gets the tickets
  survey: {
    table: 'asmt_metric_result',
    by: 'sys_created_on',
    filter: 'instance.state=complete^actual_value>=0',
    fields: 'instance,instance.trigger_id,instance.taken_on,instance.metric_type,metric,metric.min,metric.max,actual_value',
    optional: true,
  },
};

export interface ImportFile {
  name: string;
  blob: Blob;
}

/** What the ServiceNow tab sends: progress, one file per export as it lands (an old bookmark sends every
 * file in one message), a note for an export it skipped, then done; or an error that stops it. */
export type ImportMessage =
  | { type: 'svcland-files'; files: ImportFile[]; notes: string[] }
  | { type: 'svcland-progress'; text: string }
  | { type: 'svcland-note'; text: string }
  | { type: 'svcland-done' }
  | { type: 'svcland-error'; message: string };

const DAY_MS = 86_400_000;
const addDays = (day: string, n: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);

/**
 * The first day to export: the day before the OLDER dataset's last upload (in `timeZone`), so a
 * missed day is never skipped and the overlap is harmless (SVCLand keeps the newest row per
 * ticket); 14 days back when nothing is on record; never more than 60 days back.
 */
export function sinceDay(sources: Sources | null, today: string, timeZone: string): string {
  const uploads = (sources?.datasets ?? []).map((d) => d.last_upload_at).filter((u): u is string => !!u);
  const since = uploads.length
    ? addDays(uploads.map((u) => dayIn(timeZone, new Date(u))).sort()[0], -1)
    : addDays(today, -LOOKBACK_DAYS);
  const floor = addDays(today, -MAX_DAYS);
  return since < floor ? floor : since > today ? today : since;
}

/** Only the ServiceNow window that opened this page, at `origin`, with .xlsx blobs under 30 MB. */
export function readMessage(e: MessageEvent, opener: unknown, origin: string): ImportMessage | null {
  if (!origin || e.origin !== origin || !opener || e.source !== opener || !e.data || typeof e.data !== 'object') return null;
  const data = e.data as { type?: unknown; files?: unknown; message?: unknown; notes?: unknown; text?: unknown };
  if (data.type === 'svcland-error') return { type: 'svcland-error', message: String(data.message ?? '').slice(0, 300) };
  if (data.type === 'svcland-progress' || data.type === 'svcland-note') return { type: data.type, text: String(data.text ?? '').slice(0, 300) };
  if (data.type === 'svcland-done') return { type: 'svcland-done' };
  if (data.type !== 'svcland-files' || !Array.isArray(data.files)) return null;
  const files = data.files.filter(
    (f): f is ImportFile =>
      !!f && typeof f.name === 'string' && /^[\w.-]+\.xlsx$/.test(f.name) && f.blob instanceof Blob && f.blob.size <= MAX_FILE_BYTES,
  );
  const notes = (Array.isArray(data.notes) ? data.notes : []).slice(0, 10).map((n) => String(n).slice(0, 300));
  return files.length === data.files.length && files.length ? { type: 'svcland-files', files, notes } : null;
}

/**
 * The code the bookmark runs in the ServiceNow tab, kept as plain text so the app's build never
 * rewrites it (the build turns async functions into helpers that would not exist in that tab).
 * APP, SOURCES and PATH are filled in by bookmarkletHref. SVCLand answers with the day to export
 * changes from and the whole past months to export again (jobs); every value it sends is checked
 * before it reaches a query.
 */
const BOOKMARK_JS = `(async (svc, sources, path) => {
  const w = window.open(svc + path, 'svcland-import');
  if (!w) { alert('Allow pop-ups for ServiceNow, then click Send to SVCLand again.'); return; }
  try {
    const ask = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SVCLand did not answer. Sign in to SVCLand in that tab, then click again.')), 120000);
      const on = (e) => {
        if (e.origin === svc && e.source === w && e.data && e.data.type === 'svcland-ready') {
          clearTimeout(timer); removeEventListener('message', on); resolve(e.data);
        }
      };
      addEventListener('message', on);
    });
    const day = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
    const since = String(ask.since);
    if (!day.test(since)) throw new Error('SVCLand sent an unexpected date.');
    const at = (d) => "javascript:gs.dateGenerate('" + d + "','00:00:00')";
    const runs = Object.keys(sources).map((ds) => ({ ds, name: ds + '-since-' + since, query: 'sys_updated_on>=' + at(since) }));
    for (const j of (Array.isArray(ask.jobs) ? ask.jobs : [])) {
      const s = j && sources[j.dataset];
      if (!s || !day.test(String(j.from)) || !day.test(String(j.to)) || !/^[0-9]{4}-[0-9]{2}$/.test(String(j.month))) continue;
      runs.push({ ds: j.dataset, month: j.month, name: j.dataset + '-month-' + j.month, query: s.by + '>=' + at(j.from) + '^' + s.by + '<' + at(j.to) });
    }
    const say = (m) => w.postMessage(m, svc);
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i], s = sources[r.ds];
      say({ type: 'svcland-progress', text: 'Exporting ' + r.name + ' from ServiceNow (' + (i + 1) + ' of ' + runs.length + ')' });
      const query = (s.filter ? s.filter + '^' : '') + r.query + '^ORDERBY' + s.by;
      const url = '/' + s.table + '_list.do?XLSX&sysparm_query=' + encodeURIComponent(query) + '&sysparm_fields=' + s.fields;
      const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 300000);
      let status = 'no answer in 5 minutes', blob = null;
      try {
        const res = await fetch(url, { credentials: 'same-origin', signal: stop.signal });
        status = 'HTTP ' + res.status;
        const got = await res.blob();
        const head = new Uint8Array(await got.slice(0, 2).arrayBuffer());
        if (res.ok && head[0] === 80 && head[1] === 75) blob = got;
      } catch (e) { /* timed out or the network dropped: status says which */ }
      clearTimeout(timer);
      if (!blob) {
        const why = 'ServiceNow did not export ' + r.name + ' (' + status + ').';
        if (s.optional || r.month) { say({ type: 'svcland-note', text: why }); continue; }
        throw new Error(why + ' Check that you are signed in to ServiceNow.');
      }
      say({ type: 'svcland-files', files: [{ name: 'servicenow-' + r.name + '.xlsx', blob }], notes: [] });
    }
    say({ type: 'svcland-done' });
  } catch (err) {
    w.postMessage({ type: 'svcland-error', message: String((err && err.message) || err) }, svc);
  }
})(APP, SOURCES, PATH).catch((e) => alert(e.message))`;

/** SOURCES, with the instance's own field for an incident's type where it has one. */
export function sourcesWith(incidentTypeField: string): Readonly<Record<string, ExportSource>> {
  if (!/^\w+$/.test(incidentTypeField)) return SOURCES;
  const incident = SOURCES['incident'];
  return { ...SOURCES, incident: { ...incident, fields: incident.fields.replace(',category,', `,${incidentTypeField},category,`) } };
}

/** The bookmark's address for an SVCLand at `svcland` (its origin). It holds no credentials. */
export function bookmarkletHref(svcland: string, incidentTypeField = ''): string {
  const filled = BOOKMARK_JS.replace('APP, SOURCES, PATH', [svcland, sourcesWith(incidentTypeField), IMPORT_PATH].map((a) => JSON.stringify(a)).join(', '));
  return `javascript:${filled.replace(/\n\s*/g, ' ')};void 0`;
}
