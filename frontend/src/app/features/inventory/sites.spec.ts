import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AuthService } from '../../core/auth.service';
import { Site, Warehouse } from '../../core/models';
import { ReferenceService } from '../../core/reference.service';
import { InventoryComponent } from './inventory.component';
import { WarehousesSheetComponent } from './inventory-sheets.component';
import { WarehouseKey } from './key-model';
import { KeyRegistryComponent } from './key-registry.component';
import { KeyEditSheetComponent } from './key-sheets.component';

const SOUTH: Site = { key: 'south', name: 'South', sort: 0 };
const NORTH: Site = { key: 'north', name: 'North', sort: 1 };
const CAGE: Warehouse = { id: 4, name: 'Cage', building: 'North', room: '1-01', note: 'Spare' };
const key = (id: number, site: string): WarehouseKey => ({
  id, registry_no: id, site, warehouse: null, label: `Key ${id}`, code: '', copies: 1, notes: '', open_issues: [],
});

describe('sites in the inventory', () => {
  let http: HttpTestingController;
  let level: string;

  beforeEach(() => {
    level = 'manage';
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
        { provide: AuthService, useValue: { user: () => null, can: (m: string, l: string) => m === 'inventory' && (l === 'view' || l === level) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  async function settle<T>(f: ComponentFixture<T>): Promise<HTMLElement> {
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }
  const reply = (req: TestRequest, data: unknown): void => req.flush({ success: true, data, error: null });
  const refuse = (req: TestRequest, detail: string): void => req.flush({ detail }, { status: 409, statusText: 'Conflict' });
  const lists = (...sites: Site[]): void => reply(http.expectOne('/api/reference'), { networks: [], sites, categories: [] });
  const select = (el: HTMLElement, css: string): HTMLSelectElement => el.querySelector<HTMLSelectElement>(css)!;
  const texts = (s: HTMLSelectElement): string[] => Array.from(s.options).map((o) => o.text.trim());
  const press = (el: HTMLElement, text: string): void =>
    Array.from(el.querySelectorAll('button')).find((b) => (b.getAttribute('aria-label') ?? b.textContent!.trim()) === text)!.click();

  describe('keys', () => {
    it('are ordered by the list, with unlisted sites and no site last, and keep an unlisted site', async () => {
      const f = TestBed.createComponent(KeyRegistryComponent);
      f.detectChanges();
      reply(http.expectOne('/api/inventory/warehouses'), []);
      reply(http.expectOne('/api/keys'), [key(1, ''), key(2, 'North'), key(3, 'Gone'), key(4, 'South')]);
      const loading = TestBed.inject(ReferenceService).load();
      lists(SOUTH, NORTH);
      await loading;
      f.componentInstance.keyView.set('table');
      f.componentInstance.keyEditMode.set(true);
      const el = await settle(f);
      const picks = Array.from(el.querySelectorAll<HTMLSelectElement>('.kt-site'));
      expect(picks.map((s) => s.value)).toEqual(['South', 'North', '', 'Gone']);
      expect(texts(picks[0])).toEqual(['None', 'South', 'North']);
      expect(texts(picks[3])).toEqual(['None', 'South', 'North', 'Gone']);
    });

    it('may have no site, even while the list cannot be read', async () => {
      const f = TestBed.createComponent(KeyEditSheetComponent);
      f.componentInstance.draft.label = 'Gate';
      let el = await settle(f);
      f.componentInstance.draft.label = 'Gate';
      http.expectOne('/api/reference').error(new ProgressEvent('error'));
      el = await settle(f);
      expect(texts(select(el, '#k-site'))).toEqual(['No site']);
      expect(el.querySelector('app-list-field')!.textContent).toContain('Could not load the sites.');
      press(el, 'Try again');
      lists();
      el = await settle(f);
      expect(el.querySelector('app-list-field .none')).toBeNull();
      press(el, 'Save');
      const post = http.expectOne('/api/keys');
      expect(post.request.body.site).toBe('');
      reply(post, null);
    });

    it('keep their site in the sheet, listed or not, and send the one picked', async () => {
      const f = TestBed.createComponent(KeyEditSheetComponent);
      f.componentRef.setInput('key', key(3, 'Gone'));
      await settle(f);
      lists(SOUTH, NORTH);
      const el = await settle(f);
      const pick = select(el, '#k-site');
      expect([pick.value, texts(pick)]).toEqual(['Gone', ['No site', 'South', 'North', 'Gone']]);
      pick.value = 'North';
      pick.dispatchEvent(new Event('change'));
      press(el, 'Save');
      const put = http.expectOne('/api/keys/3');
      expect(put.request.body.site).toBe('North');
      reply(put, null);
    });
  });

  describe('the warehouses sheet', () => {
    let f: ComponentFixture<WarehousesSheetComponent>;
    let changes: number;

    beforeEach(async () => {
      changes = 0;
      f = TestBed.createComponent(WarehousesSheetComponent);
      f.componentRef.setInput('warehouses', [CAGE]);
      f.componentInstance.changed.subscribe(() => changes++);
      document.body.appendChild(f.nativeElement);
      await settle(f);
    });
    afterEach(() => (f.nativeElement as HTMLElement).remove());

    async function open(button: string, ...sites: Site[]): Promise<HTMLElement> {
      press(await settle(f), button);
      await settle(f);
      lists(...sites);
      return settle(f);
    }
    async function type(el: HTMLElement, id: string, value: string): Promise<void> {
      const box = el.querySelector<HTMLInputElement>(`#${id}`)!;
      box.value = value;
      box.dispatchEvent(new Event('input'));
      await settle(f);
    }

    it('adds a warehouse at the first site until one is picked', async () => {
      const el = await open('New warehouse', SOUTH, NORTH);
      expect(document.activeElement).toBe(el.querySelector('h2'));
      expect(el.querySelector<HTMLButtonElement>('.sheet-foot .btn-primary')!.disabled).toBeTrue();
      await type(el, 'w-name', ' Attic ');
      expect(select(el, '#w-site').value).toBe('South');
      press(el, 'Save');
      const post = http.expectOne('/api/inventory/warehouses');
      expect(post.request.method).toBe('POST');
      expect(post.request.body).toEqual({ name: 'Attic', building: 'South', room: '', note: '' });
      reply(post, null);
      await settle(f);
      expect(el.querySelector('h2')!.textContent).toBe('Warehouses');
      expect(changes).toBe(1);
    });

    it('edits one, keeping a site the list does not have', async () => {
      const el = await open('Edit Cage', SOUTH);
      expect(select(el, '#w-site').value).toBe('North');
      await type(el, 'w-room', '2-02');
      press(el, 'Save');
      const patch = http.expectOne('/api/inventory/warehouses/4');
      expect(patch.request.method).toBe('PATCH');
      expect(patch.request.body).toEqual({ name: 'Cage', building: 'North', room: '2-02', note: 'Spare' });
      reply(patch, null);
      await settle(f);
      expect(changes).toBe(1);
    });

    it('asks before it deletes, and shows why it was refused', async () => {
      const el = await open('Edit Cage', NORTH);
      const ask = spyOn(window, 'confirm').and.returnValue(false);
      press(el, 'Delete');
      ask.and.returnValue(true);
      press(el, 'Delete');
      expect(ask).toHaveBeenCalledWith('Delete the warehouse Cage? This cannot be undone.');
      refuse(http.expectOne('/api/inventory/warehouses/4'), 'Used by 3 assets and 1 key');
      await settle(f);
      expect(el.querySelector('[role=alert]')!.textContent).toBe('Used by 3 assets and 1 key');
      expect(changes).toBe(0);
      press(el, 'Delete');
      reply(http.expectOne('/api/inventory/warehouses/4'), null);
      await settle(f);
      expect(el.querySelector('h2')!.textContent).toBe('Warehouses');
      expect(changes).toBe(1);
    });

    it('cannot save without a site', async () => {
      const el = await open('New warehouse');
      await type(el, 'w-name', 'Attic');
      expect(el.textContent).toContain('A site must be added in Admin first.');
      expect(el.querySelector<HTMLButtonElement>('.sheet-foot .btn-primary')!.disabled).toBeTrue();
    });
  });

  it('clears the warehouse filter when that warehouse is gone, and only then', async () => {
    const f = TestBed.createComponent(InventoryComponent);
    const answer = (warehouses: Warehouse[]): string[] => http.match(() => true).map((r) => {
      reply(r, r.request.url.endsWith('/reference') ? { networks: [], sites: [], categories: [] } : r.request.url.endsWith('/warehouses') ? warehouses : []);
      return r.request.urlWithParams;
    });
    f.detectChanges();
    answer([CAGE]);
    const el = await settle(f);
    const filter = select(el, "select[aria-label='Warehouse']");
    filter.value = '4';
    filter.dispatchEvent(new Event('change'));
    answer([]);

    f.componentInstance.onWarehousesChanged();
    answer([CAGE]);
    await settle(f);
    expect(filter.value).toBe('4');
    expect(answer([])).toEqual([]);

    f.componentInstance.onWarehousesChanged();
    answer([]);
    await settle(f);
    expect(f.componentInstance.filterWarehouse).toBe('');
    expect(filter.value).toBe('');
    expect(answer([])).toContain('/api/inventory/assets');
  });

  it('opens the sheet from the warehouse filter, for managers only, and reads what a change touches', async () => {
    const answer = (): void => http.match(() => true).forEach((r) =>
      reply(r, r.request.url.endsWith('/reference') ? { networks: [], sites: [NORTH], categories: [] } : []));
    for (level of ['view', 'manage']) {
      const f = TestBed.createComponent(InventoryComponent);
      f.detectChanges();
      answer();
      const el = await settle(f);
      const button = el.querySelector<HTMLButtonElement>('.filters .rooms-btn');
      expect(!!button).toBe(level === 'manage');
      if (!button) continue;
      button.click();
      await settle(f);
      f.componentInstance.onWarehousesChanged();
      const read = http.match(() => true).map((r) => (reply(r, []), r.request.url));
      expect(new Set(read)).toEqual(new Set(['/api/inventory/warehouses', '/api/inventory/assets', '/api/keys']));
      expect(el.querySelector('app-warehouses-sheet')).not.toBeNull();
    }
  });
});
