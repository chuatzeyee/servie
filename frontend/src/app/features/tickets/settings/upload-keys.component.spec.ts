import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ApplicationRef, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/auth.service';
import { User } from '../../../core/models';
import { SourceBatch, Sources } from '../models';
import { TicketsStore } from '../state/tickets-store';
import { SourcesComponent } from './sources.component';
import { CreatedUploadKey, UploadKey, keyErrorMessage, stampTime, validKeyName, withoutToken } from './upload-keys-api';
import { UploadKeysComponent } from './upload-keys.component';

const LIST = '/api/upload-keys';
/** The real token's shape: 'svcu_' and 43 URL-safe characters. */
const TOKEN = `svcu_${'Ab3-_'.repeat(8)}xyz`;
const INK_3 = 'rgb(165, 155, 139)';

/** An ISO stamp for a local wall-clock time, so expectations hold in any time zone. */
const local = (month: number, day: number, hour = 0, minute = 0): string => new Date(2026, month - 1, day, hour, minute).toISOString();

const key = (over: Partial<UploadKey> = {}): UploadKey => ({
  id: 7, name: 'Nightly sync', created_by: 'Maria Santos', created_at: local(10, 5, 9, 30), last_used_at: local(10, 11, 0, 1),
  revoked_at: null, status: 'active', ...over,
});
const createdKey = (): CreatedUploadKey => ({ ...key({ last_used_at: null }), token: TOKEN });

const ok = <T>(data: T) => ({ success: true, data, error: null });
const text = (el: Element | null | undefined): string => el?.textContent?.replace(/\s+/g, ' ').trim() ?? '';
/** Let promises and zero-delay timers (copy, focus) run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));
const isAdmin = signal(true); // what AuthService says about the user; each suite sets it before rendering

const SERVICENOW: Partial<User> = { ticket_system: { name: 'ServiceNow', url: 'https://servicenow.example.com', direct_upload: true } };
let signedIn = SERVICENOW;

describe('UploadKeysComponent', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<UploadKeysComponent>;
  let el: HTMLElement;

  beforeEach(() => {
    isAdmin.set(true);
    TestBed.configureTestingModule({
      imports: [UploadKeysComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { user: () => signedIn, can: () => isAdmin() } }],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function refresh(): void {
    fixture.detectChanges();
    TestBed.flushEffects();
    fixture.detectChanges();
    TestBed.inject(ApplicationRef).tick(); // afterNextRender hooks (focus moves) run on the app's render
  }

  function render(): void {
    fixture = TestBed.createComponent(UploadKeysComponent);
    el = fixture.nativeElement as HTMLElement;
    refresh();
  }

  function renderWith(keys: UploadKey[]): void {
    render();
    http.expectOne({ method: 'GET', url: LIST }).flush(ok(keys));
    refresh();
  }

  const button = (label: string, root: ParentNode = el): HTMLButtonElement | undefined =>
    Array.from(root.querySelectorAll('button')).find((b) => text(b) === label);
  const rows = (): HTMLTableRowElement[] => Array.from(el.querySelectorAll('tbody tr'));
  const dialog = (): HTMLDialogElement => el.querySelector('dialog') as HTMLDialogElement;
  const color = (node: Element | null): string => (node ? getComputedStyle(node).color : '');

  function typeName(value: string): void {
    const input = el.querySelector<HTMLInputElement>('#key-name')!;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    refresh();
  }

  function submit(): void {
    el.querySelector('form')!.dispatchEvent(new Event('submit'));
    refresh();
  }

  /** Open the New key form; ngModel joins the form in a microtask, so wait for it before typing. */
  async function openForm(): Promise<void> {
    button('New key')!.click();
    refresh();
    await settle();
  }

  async function createKey(): Promise<void> {
    await openForm();
    typeName('Nightly sync');
    submit();
    http.expectOne({ method: 'POST', url: LIST }).flush(ok(createdKey()), { status: 201, statusText: 'Created' });
    refresh();
  }

  it('lists the keys: name, creator, dates, "Never used" and a quiet status; revoked ones greyed, kept, not revocable', () => {
    const oldJob = key({ id: 5, name: 'Old VM job', created_by: null, last_used_at: null, status: 'inactive' });
    renderWith([key(), oldJob, key({ id: 3, name: 'Trial', status: 'revoked', revoked_at: local(10, 2, 14, 5) })]);
    expect(text(el.querySelector('h2'))).toBe('Automatic uploads');
    expect(text(el.querySelector('.sub'))).toBe(
      'Keys let a scheduled job upload ServiceNow exports. A key works only for uploads and stops if the admin who made it is disabled.',
    );
    const [active, inactive, revoked] = rows();
    expect(['.name', '.day', '.by', '.used', '.label'].map((cell) => text(active.querySelector(cell)))).toEqual([
      'Nightly sync', 'Created 5 Oct 2026', 'by Maria Santos', 'Last used 11 Oct 2026 at 00:01', 'Active',
    ]);
    expect(active.querySelector('.made')?.getAttribute('title')).toBe('Created 5 Oct 2026 at 09:30');

    expect(text(inactive.querySelector('.by'))).toBe('by Unknown');
    expect(text(inactive.querySelector('.used'))).toBe('Never used');
    expect(text(inactive.querySelector('.label'))).toBe('Inactive');
    expect(inactive.querySelector('.label')?.getAttribute('title')).toContain('disabled or no longer an admin');

    expect(revoked.getAttribute('data-status')).toBe('revoked');
    expect(text(revoked.querySelector('.label'))).toBe('Revoked');
    expect(revoked.querySelector('.label')?.getAttribute('title')).toBe('Revoked 2 Oct 2026 at 14:05');
    expect(color(revoked.querySelector('.name'))).toBe(INK_3);
    expect(color(active.querySelector('.name'))).not.toBe(INK_3);

    const revokeLabels = rows().map((r) => r.querySelector('button')?.getAttribute('aria-label') ?? null);
    expect(revokeLabels).toEqual(['Revoke Nightly sync', 'Revoke Old VM job', null]);
  });

  it('shows a loading state, then "No upload keys yet" when there are none', () => {
    render();
    expect(text(el.querySelector('[role="status"]'))).toBe('Loading upload keys...');
    expect(el.querySelector('.skeleton')).not.toBeNull();
    http.expectOne(LIST).flush(ok([]));
    refresh();
    expect(el.querySelector('.skeleton, table')).withContext('no skeleton, no table').toBeNull();
    expect(text(el.querySelector('tk-empty-state h3'))).toBe('No upload keys yet');
    expect(button('New key')).toBeDefined();
  });

  it('creates a key from the trimmed name and shows its token once, with the warning and Copy', async () => {
    renderWith([key({ id: 3, name: 'Trial', status: 'revoked', revoked_at: local(10, 2) })]);
    await openForm();
    expect(document.activeElement?.id).withContext('focus moves to the name').toBe('key-name');

    const create = button('Create key')!;
    expect(create.disabled).withContext('empty name').toBeTrue();
    typeName('   ');
    expect(create.disabled).withContext('spaces only').toBeTrue();
    typeName('  Nightly sync  ');
    expect(create.disabled).toBeFalse();
    submit();
    const req = http.expectOne({ method: 'POST', url: LIST });
    expect(req.request.body).toEqual({ name: 'Nightly sync' });
    expect(button('Creating...')?.disabled).toBeTrue();
    req.flush(ok(createdKey()), { status: 201, statusText: 'Created' });
    refresh();
    await settle();

    const token = el.querySelector<HTMLTextAreaElement>('textarea.token')!;
    expect(token.value).toBe(TOKEN);
    expect(token.readOnly).toBeTrue();
    expect(text(el.querySelector('.warn'))).toBe('Copy it now. It will not be shown again.');
    expect(document.activeElement).withContext('focus moves to Copy').toBe(button('Copy')!);
    expect(el.querySelector('form')).withContext('the form closes').toBeNull();
    expect(button('New key')).withContext('one new key at a time').toBeUndefined();
    // the new key heads the list, which never holds the token
    expect(rows().map((r) => text(r.querySelector('.name')))).toEqual(['Nightly sync', 'Trial']);
    expect(text(rows()[0].querySelector('.used'))).toBe('Never used');
    expect(el.querySelector('table')!.innerHTML).not.toContain(TOKEN);

    const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    button('Copy')!.click();
    await settle();
    refresh();
    expect(write).toHaveBeenCalledOnceWith(TOKEN);
    expect(button('Copied')).toBeDefined();
    expect(text(el.querySelector('[aria-live]'))).toBe('Key copied');

    button('Done')!.click();
    refresh();
    await settle();
    expect(el.querySelector('textarea')).toBeNull();
    expect(el.innerHTML).not.toContain(TOKEN);
    expect(document.activeElement).withContext('focus returns to New key').toBe(button('New key')!);
  });

  it('says how to copy by hand when the clipboard refuses', async () => {
    renderWith([]);
    await createKey();
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new DOMException('denied', 'NotAllowedError'));
    spyOn(document, 'execCommand').and.returnValue(false);
    button('Copy')!.click();
    await settle();
    refresh();
    expect(text(el.querySelector('.reveal [role="alert"]'))).toBe('Could not copy. Select the key and press Ctrl+C.');
    expect(el.querySelector<HTMLTextAreaElement>('textarea.token')!.value).toBe(TOKEN);
  });

  it('cancels a new key with Cancel or Escape without sending anything', async () => {
    renderWith([]);
    await openForm();
    typeName('Half typed');
    button('Cancel', el.querySelector('form')!)!.click();
    refresh();
    expect(el.querySelector('form')).toBeNull();
    await openForm();
    expect(el.querySelector<HTMLInputElement>('#key-name')!.value).withContext('starts empty again').toBe('');
    el.querySelector('form')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    refresh();
    expect(el.querySelector('form')).toBeNull();
  });

  it('explains a refused name, a rate limit, a non-admin and a server fault in plain words', async () => {
    renderWith([]);
    await openForm();
    const cases: [number, string | object, string][] = [
      [422, { detail: [{ type: 'string_too_long', loc: ['body', 'name'], msg: 'too long' }] }, 'Give the key a name of 1 to 60 characters.'],
      [429, { success: false, data: null, error: 'Too many requests. Wait a while and try again' }, 'Too many changes in a short time. Wait a minute and try again.'],
      [403, { detail: 'You don\'t have access to this. Ask an administrator' }, 'Only admins can manage upload keys.'],
      [409, { success: false, data: null, error: 'This clashes with something already saved. Reload the page and try again' }, 'This clashes with something already saved. Reload the page and try again'],
      [500, 'Internal Server Error', 'Could not create the key.'],
    ];
    for (const [status, body, message] of cases) {
      typeName('Nightly sync');
      submit();
      http.expectOne({ method: 'POST', url: LIST }).flush(body, { status, statusText: 'Error' });
      refresh();
      expect(text(el.querySelector('form [role="alert"]'))).withContext(String(status)).toBe(message);
      expect(el.querySelector('textarea')).toBeNull();
    }
  });

  it('says so when the list cannot load, and Retry loads it', () => {
    render();
    http.expectOne(LIST).flush('Internal Server Error', { status: 500, statusText: 'Internal Server Error' });
    refresh();
    expect(text(el.querySelector('.failed p'))).toBe('Could not load the upload keys.');
    button('Retry')!.click();
    refresh();
    expect(el.querySelector('.skeleton')).withContext('loading again').not.toBeNull();
    http.expectOne(LIST).error(new ProgressEvent('error'));
    refresh();
    expect(text(el.querySelector('.failed p'))).toBe('Cannot reach the server. Check your connection.');
    button('Retry')!.click();
    http.expectOne(LIST).flush(ok([key()]));
    refresh();
    expect(el.querySelector('.failed')).toBeNull();
    expect(rows().length).toBe(1);
  });

  it('revokes a key only after confirmation, then keeps it greyed for history', async () => {
    renderWith([key(), key({ id: 5, name: 'Spare' })]);
    rows()[0].querySelector('button')!.click();
    refresh();
    expect(dialog().open).toBeTrue();
    expect(text(dialog().querySelector('h2'))).toBe('Revoke this upload key?');
    expect(text(dialog().querySelector('.dlg-name'))).toBe('Nightly sync');
    button('Cancel', dialog())!.click();
    refresh();
    expect([dialog().open, rows()[0].getAttribute('data-status')]).withContext('cancelled').toEqual([false, 'active']);
    http.expectNone(`${LIST}/7`);

    rows()[0].querySelector('button')!.click();
    refresh();
    button('Revoke key', dialog())!.click();
    const req = http.expectOne({ method: 'DELETE', url: `${LIST}/7` });
    refresh();
    expect(button('Revoking...', dialog())?.disabled).toBeTrue();
    req.flush(ok(key({ status: 'revoked', revoked_at: local(10, 11, 9) })));
    refresh();
    await settle();

    expect(dialog().open).toBeFalse();
    expect(rows().length).toBe(2);
    expect(rows()[0].getAttribute('data-status')).toBe('revoked');
    expect(text(rows()[0].querySelector('.label'))).toBe('Revoked');
    expect(rows()[0].querySelector('button')).toBeNull();
    expect(text(rows()[1].querySelector('.label'))).withContext('the other key is untouched').toBe('Active');
    expect(text(el.querySelector('[aria-live]'))).toBe('Key Nightly sync revoked');
    expect(document.activeElement).withContext('focus lands on New key').toBe(button('New key')!);
  });

  it('keeps the dialog open with the reason in plain words when the revoke fails', () => {
    renderWith([key()]);
    rows()[0].querySelector('button')!.click();
    refresh();
    button('Revoke key', dialog())!.click();
    http.expectOne(`${LIST}/7`).flush({ detail: 'Upload key not found' }, { status: 404, statusText: 'Not Found' });
    refresh();
    expect(dialog().open).toBeTrue();
    expect(text(dialog().querySelector('[role="alert"]'))).toBe('Upload key not found');
    expect(button('Revoke key', dialog())?.disabled).toBeFalse();
    expect(rows()[0].getAttribute('data-status')).toBe('active');
  });

  it('keeps a shown token while another key is revoked, and forgets it with its own key', async () => {
    renderWith([key({ id: 5, name: 'Spare' })]);
    await createKey();
    const revoke = async (row: number, id: number): Promise<void> => {
      rows()[row].querySelector('button')!.click();
      refresh();
      button('Revoke key', dialog())!.click();
      http.expectOne(`${LIST}/${id}`).flush(ok(key({ id, status: 'revoked', revoked_at: local(10, 11, 9) })));
      refresh();
      await settle();
    };
    await revoke(1, 5);
    expect(el.querySelector<HTMLTextAreaElement>('textarea.token')?.value).toBe(TOKEN);
    expect(document.activeElement).withContext('New key is hidden: focus stays in the panel').toBe(button('Copy')!);
    await revoke(0, 7);
    expect(el.querySelector('textarea')).toBeNull();
    expect(document.activeElement).withContext('the panel closed: focus on New key').toBe(button('New key')!);
  });

  it('shows nothing and asks nothing for anyone but an admin', () => {
    isAdmin.set(false);
    render();
    http.expectNone(LIST);
    expect(el.querySelector('section, dialog')).toBeNull();
  });
});

describe('Data sources', () => {
  const store = { sources: signal<Sources | null>(null), sourcesError: signal(null), isManager: signal(false), today: signal(new Date(2026, 9, 11)) };
  const newestFiles = (n: number): SourceBatch[] => Array.from({ length: n }, (_, i) => ({
    id: n - i, filename: `servicenow-incident-${n - i}.xlsx`, dataset: 'incident', row_count: 40, live_rows: 40,
    first_opened: null, last_opened: null, uploaded_by: null, created_at: local(10, 11),
  }));
  let http: HttpTestingController;
  let page: ComponentFixture<SourcesComponent>;

  function renderSources(admin: boolean, files = 0): HTMLElement {
    isAdmin.set(admin);
    store.sources.set(files ? { datasets: [], batches: newestFiles(files) } : null);
    TestBed.configureTestingModule({
      imports: [SourcesComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), { provide: AuthService, useValue: { user: () => signedIn, can: () => isAdmin() } }, { provide: TicketsStore, useValue: store },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    page = TestBed.createComponent(SourcesComponent);
    page.detectChanges();
    return page.nativeElement as HTMLElement;
  }

  afterEach(() => {
    signedIn = SERVICENOW;
    http.verify();
  });

  it('leaves Automatic uploads out for everyone but admins', () => {
    expect(renderSources(false).querySelector('app-upload-keys')).toBeNull();
    http.expectNone(LIST);
  });

  it('puts the ServiceNow button after Import tickets, then Automatic uploads for admins', () => {
    expect(Array.from(renderSources(true).querySelectorAll('section.card h2'), text)).toEqual([
      'Import tickets', 'Send from ServiceNow', 'Automatic uploads',
    ]);
    http.expectOne(LIST).flush(ok([]));
  });

  it('without a ServiceNow address offers any system, and no button', () => {
    signedIn = {};
    const page = renderSources(true);
    http.expectOne('/api/tickets/import/systems').flush(ok([]));
    http.expectOne(LIST).flush(ok([]));
    expect(page.querySelector('app-ticket-import')).not.toBeNull();
    expect(page.querySelector('app-upload-zone, app-servicenow-button')).toBeNull();
    expect(page.textContent).not.toContain('ServiceNow');
  });

  it('keeps the one-step upload where the columns are known', () => {
    expect(renderSources(false).querySelector('app-upload-zone')).not.toBeNull();
  });

  it('lists the newest 20 uploaded files, every one on request, and no toggle for 20 or fewer', () => {
    const el = renderSources(false, 23);
    const names = (): string[] => Array.from(el.querySelectorAll('#src-files-list .name'), text);
    const toggle = (): HTMLButtonElement | null => el.querySelector('button.more');
    expect([names().length, names()[0], names()[19]]).toEqual([20, 'servicenow-incident-23.xlsx', 'servicenow-incident-4.xlsx']);
    expect([text(toggle()), toggle()?.getAttribute('aria-expanded')]).toEqual(['Show all 23 files', 'false']);
    toggle()!.click();
    page.detectChanges();
    expect([names().length, names()[22]]).toEqual([23, 'servicenow-incident-1.xlsx']);
    expect([text(toggle()), toggle()?.getAttribute('aria-expanded')]).toEqual(['Show the latest 20', 'true']);
    toggle()!.click();
    page.detectChanges();
    expect(names().length).withContext('the newest 20 again').toBe(20);
    store.sources.set({ datasets: [], batches: newestFiles(20) });
    page.detectChanges();
    expect([names().length, toggle()]).withContext('20 files need no toggle').toEqual([20, null]);
  });
});

describe('upload key helpers', () => {
  it('checks a name the way the API does: 1 to 60 characters once trimmed', () => {
    expect(['', '   ', ' a ', 'x'.repeat(60), 'x'.repeat(61)].map(validKeyName)).toEqual([false, false, true, true, false]);
  });

  it('drops the token from the key the list keeps', () => {
    expect(withoutToken(createdKey())).toEqual(key({ last_used_at: null }));
  });

  it('reads a stamp without a zone as UTC, the way SQLite hands it back', () => {
    const zoned = stampTime('2026-10-10T16:01:00+00:00');
    expect(['2026-10-10T16:01:00', '2026-10-10T16:01:00.123456Z'].map(stampTime)).toEqual([zoned, zoned]);
    expect([stampTime(local(10, 11, 0, 1)), stampTime('not a date')]).toEqual(['11 Oct 2026 at 00:01', 'not a date']);
  });

  it('keeps server sentences and words the rest plainly', () => {
    const fail = (status: number, error: unknown): HttpErrorResponse => new HttpErrorResponse({ status, error });
    expect(keyErrorMessage(fail(404, { detail: 'Upload key not found' }), 'x')).toBe('Upload key not found');
    expect(keyErrorMessage(fail(0, null), 'x')).toBe('Cannot reach the server. Check your connection.');
    expect(keyErrorMessage(fail(422, { detail: 'Name taken' }), 'x', 'y')).toBe('Name taken');
    expect(keyErrorMessage(new Error('boom'), 'Could not revoke the key.')).toBe('Could not revoke the key.');
  });
});
