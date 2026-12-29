import { Sources } from '../models';
import { IMPORT_PATH, SOURCES, MAX_FILE_BYTES, bookmarkletHref, readMessage, sinceDay, sourcesWith } from './servicenow-link';

const sources = (...uploads: (string | null)[]): Sources =>
  ({ datasets: uploads.map((u, i) => ({ dataset: i ? 'interaction' : 'incident', last_upload_at: u })), batches: [] }) as unknown as Sources;

const SERVICENOW_ORIGIN = 'https://servicenow.example.com';
const event = (data: unknown, origin = SERVICENOW_ORIGIN, source: unknown = window): MessageEvent =>
  ({ data, origin, source }) as unknown as MessageEvent;

describe('servicenow-link', () => {
  it('starts the day before the older last upload, in the organisation\'s time', () => {
    // 5 Oct 23:30 local is 15:30 UTC on 5 Oct; 9 Oct 01:00 local is 8 Oct 17:00 UTC
    expect(sinceDay(sources('2026-10-05T15:30:00Z', '2026-10-08T17:00:00Z'), '2026-10-11', 'Asia/Manila')).toBe('2026-10-04');
    // 5 Oct 11:30 and 8 Oct 13:00 in New York
    expect(sinceDay(sources('2026-10-05T15:30:00Z', '2026-10-08T17:00:00Z'), '2026-10-11', 'America/New_York')).toBe('2026-10-04');
    // 16:30 UTC is already the 6th in Manila, not in New York
    expect(sinceDay(sources('2026-10-05T16:30:00Z'), '2026-10-11', 'Asia/Manila')).toBe('2026-10-05');
    expect(sinceDay(sources('2026-10-05T16:30:00Z'), '2026-10-11', 'America/New_York')).toBe('2026-10-04');
    expect(sinceDay(sources(null, null), '2026-10-11', 'UTC')).toBe('2026-09-27');
    expect(sinceDay(sources('2026-01-01T00:00:00Z'), '2026-10-11', 'UTC')).toBe('2026-08-12');
    expect(sinceDay(null, '2026-10-11', 'UTC')).toBe('2026-09-27');
  });

  it('only takes .xlsx blobs from the ServiceNow window that opened the page', () => {
    const files = [{ name: 'servicenow-incident-since-2026-10-04.xlsx', blob: new Blob(['PK']) }];
    expect(readMessage(event({ type: 'svcland-files', files }), window, SERVICENOW_ORIGIN)).toEqual({ type: 'svcland-files', files, notes: [] });
    const noted = readMessage(event({ type: 'svcland-files', files, notes: ['x'.repeat(400), 7] }), window, SERVICENOW_ORIGIN);
    expect(noted?.type === 'svcland-files' && noted.notes).toEqual(['x'.repeat(300), '7']);
    expect(readMessage(event({ type: 'svcland-files', files }, 'https://evil.example'), window, SERVICENOW_ORIGIN)).toBeNull();
    expect(readMessage(event({ type: 'svcland-files', files }, SERVICENOW_ORIGIN, {}), window, SERVICENOW_ORIGIN)).toBeNull();
    expect(readMessage(event({ type: 'svcland-files', files }), null, SERVICENOW_ORIGIN)).toBeNull();
    expect(readMessage(event({ type: 'svcland-files', files: [{ name: 'x.exe', blob: new Blob(['a']) }] }), window, SERVICENOW_ORIGIN)).toBeNull();
    const big = { name: 'big.xlsx', blob: { size: MAX_FILE_BYTES + 1 } };
    expect(readMessage(event({ type: 'svcland-files', files: [big] }), window, SERVICENOW_ORIGIN)).toBeNull();
    expect(readMessage(event({ type: 'svcland-error', message: 'nope' }), window, SERVICENOW_ORIGIN)).toEqual({ type: 'svcland-error', message: 'nope' });
    expect(readMessage(event({ type: 'svcland-progress', text: 'a'.repeat(400) }), window, SERVICENOW_ORIGIN)).toEqual({ type: 'svcland-progress', text: 'a'.repeat(300) });
    expect(readMessage(event({ type: 'svcland-done' }), window, SERVICENOW_ORIGIN)).toEqual({ type: 'svcland-done' });
    expect(readMessage(event({ type: 'svcland-done' }, 'https://evil.example'), window, SERVICENOW_ORIGIN)).toBeNull();
  });

  it('builds a bookmark that carries the SVCLand address and no credentials', () => {
    const href = bookmarkletHref('https://svcland.example.com');
    expect(href.startsWith('javascript:(')).toBeTrue();
    expect(href).toContain('"https://svcland.example.com"');
    expect(href).toContain(JSON.stringify(IMPORT_PATH));
    expect(href).toContain(JSON.stringify(SOURCES));
    expect(href).not.toMatch(/Bearer|svcu_|password/i);
    expect(() => new Function(href.slice('javascript:'.length).replace(/;void 0$/, ''))).not.toThrow(); // parses as JS
  });

  it("asks for the instance's own field for a ticket's type, where it has one", () => {
    expect(sourcesWith('x_type')['incident'].fields).toContain('caller_id.department,x_type,category,subcategory');
    expect(bookmarkletHref('https://svcland.example.com', 'x_type')).toContain(JSON.stringify(sourcesWith('x_type')));
    expect([sourcesWith(''), sourcesWith('a"b')]).toEqual([SOURCES, SOURCES]);
  });

  it('exports walk-up close times and survey answers, the survey being optional', () => {
    expect(SOURCES['interaction'].fields.split(',')).toContain('closed_at');
    expect(SOURCES['survey'].table).toBe('asmt_metric_result');
    expect(SOURCES['survey'].optional).toBeTrue();
    expect(SOURCES['incident'].optional).toBeUndefined();
  });

  it('runs in ServiceNow: exports changes and the asked months, skips bad jobs and a refused survey', async () => {
    const svc = 'https://svcland.example.com';
    const body = bookmarkletHref(svc).slice('javascript:'.length).replace(/;void 0$/, '');
    const sent: { data: { type: string; files?: { name: string }[]; notes?: string[]; text?: string }; origin: string }[] = [];
    const tab = { postMessage: (data: never, origin: string) => sent.push({ data, origin }) };
    let listen: ((e: unknown) => void) | null = null;
    const urls: string[] = [];
    const fetchStub = async (url: string): Promise<Response> => {
      urls.push(decodeURIComponent(url));
      if (url.startsWith('/asmt_metric_result')) return new Response('<html>', { status: 403 });
      // the second month export fails: a note, and the run carries on
      return decodeURIComponent(url).includes("2025-08-01") ? new Response('<html>', { status: 500 }) : new Response(new Blob(['PK..']));
    };
    const run = new Function('window', 'alert', 'addEventListener', 'removeEventListener', 'fetch', body);
    run({ open: () => tab }, fail, (_: string, fn: (e: unknown) => void) => (listen = fn), () => undefined, fetchStub);
    const jobs = [
      { dataset: 'incident', month: '2025-09', from: '2025-09-01', to: '2025-10-01' },
      { dataset: 'incident', month: '2025-08', from: '2025-08-01', to: '2025-09-01' },
      { dataset: 'evil', month: '2025-09', from: '2025-09-01', to: '2025-10-01' },
      { dataset: 'interaction', month: '2025-09', from: "2025-09-01','x')^ORDERBY", to: '2025-10-01' },
    ];
    listen!({ origin: 'https://evil.example', source: tab, data: { type: 'svcland-ready', since: '1999-01-01' } });
    listen!({ origin: svc, source: tab, data: { type: 'svcland-ready', since: '2026-10-01', jobs } });
    const finished = (): boolean => sent.some((m) => m.data.type === 'svcland-done');
    for (let i = 0; i < 100 && !finished(); i++) await new Promise((r) => setTimeout(r, 10));

    expect(sent.every((m) => m.origin === svc)).toBeTrue();
    const kinds = sent.map((m) => m.data.type);
    expect(kinds.filter((k) => k === 'svcland-progress').length).toBe(5); // 3 changes + 2 valid months
    expect(kinds[kinds.length - 1]).toBe('svcland-done');
    const files = sent.filter((m) => m.data.type === 'svcland-files');
    expect(files.every((m) => m.data.files!.length === 1)).toBeTrue(); // one file per message, as each lands
    expect(files.map((m) => m.data.files![0].name)).toEqual([
      'servicenow-incident-since-2026-10-01.xlsx', 'servicenow-interaction-since-2026-10-01.xlsx', 'servicenow-incident-month-2025-09.xlsx',
    ]);
    expect(sent.filter((m) => m.data.type === 'svcland-note').map((m) => (m.data as unknown as { text: string }).text)).toEqual([
      'ServiceNow did not export survey-since-2026-10-01 (HTTP 403).',
      'ServiceNow did not export incident-month-2025-08 (HTTP 500).',
    ]);
    expect(urls.length).toBe(5); // the 'evil' and malformed jobs never reach a query
    expect(urls[3]).toContain("opened_at>=javascript:gs.dateGenerate('2025-09-01','00:00:00')^opened_at<javascript:gs.dateGenerate('2025-10-01','00:00:00')");
    expect(urls[2]).toContain('instance.state=complete^actual_value>=0^sys_updated_on>=');
  });
});
