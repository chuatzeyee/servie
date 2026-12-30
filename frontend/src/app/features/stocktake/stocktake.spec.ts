import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { AuthService } from '../../core/auth.service';
import { Asset, StocktakeSession, Variance, Warehouse } from '../../core/models';
import { StocktakeCountComponent } from './stocktake-count.component';
import { findAssets, knownRooms, numberForCode, quarterChoices, resultCsv, roomRows, stepQuarter } from './stocktake-model';
import { StocktakeOverviewComponent } from './stocktake-overview.component';

const room = (id: number, name: string): Warehouse => ({ id, name, building: 'Main', room: '', note: '' });
const A = room(1, 'Attic'), B = room(2, 'Basement'), C = room(3, 'Cage');
const session = (id: number, warehouse: Warehouse, quarter: string, closed = true): StocktakeSession =>
  ({ id, warehouse, quarter, started_at: '2026-10-01T01:00:00Z', closed_at: closed ? '2026-10-02T01:00:00Z' : null });
const asset = (id: number, number: string, more: Partial<Asset> = {}): Asset =>
  ({ id, inventory_number: number, serial_number: '', asset_type: 'laptop', model: 'Laptop 14', assigned_to: '', barcode: '', rfid_tag: '', warehouse: A, ...more }) as Asset;
const variance = (sighted: Asset[], missing: Asset[]): Variance =>
  ({ sighted, missing, total_sighted: sighted.length, total_expected: sighted.length + missing.length });

describe('stocktake', () => {
  describe('its figures', () => {
    it('step over the end of a year', () => {
      expect(stepQuarter('2026-Q4', 1)).toBe('2027-Q1');
      expect(stepQuarter('2026-Q1', -1)).toBe('2025-Q4');
      expect(quarterChoices('2026-Q4', [session(1, A, '2020-Q2')])).toEqual(['2027-Q1', '2026-Q4', '2026-Q3', '2026-Q2', '2026-Q1', '2025-Q4', '2020-Q2']);
    });

    it('put what is under way first, then what is left, then what is counted', () => {
      const rows = roomRows([A, B, C], [session(3, C, '2026-Q3', false), session(2, A, '2026-Q4'), session(1, B, '2026-Q3')], '2026-Q4');
      expect(rows.map((r) => [r.warehouse.name, r.state, r.session?.id ?? null, r.before?.id ?? null]))
        .toEqual([['Cage', 'open', 3, null], ['Basement', 'todo', null, 1], ['Attic', 'done', 2, null]]);
    });

    it('take the rooms from the sessions when the inventory is closed to the person', () => {
      expect(knownRooms(null, [session(1, A, '2026-Q4'), session(2, A, '2026-Q3')])).toEqual([A]);
      expect(knownRooms([], [session(1, A, '2026-Q4')])).toEqual([]);
    });

    it('turn a barcode into the number of its asset, and leave anything else', () => {
      const v = variance([asset(1, 'LT-1', { rfid_tag: 'E200' })], [asset(2, 'LT-2', { barcode: '990' })]);
      expect(['990', 'E200', 'LT-9'].map((c) => numberForCode(c, v))).toEqual(['LT-2', 'LT-1', 'LT-9']);
    });

    it('find by number, model or holder', () => {
      const all = [asset(1, 'LT-1'), asset(2, 'PC-2', { model: 'Tower', assigned_to: 'Kim' })];
      expect(findAssets(all, ' kim ').map((a) => a.id)).toEqual([2]);
      expect(findAssets(all, 'lt-').map((a) => a.id)).toEqual([1]);
      expect(findAssets(all, '').length).toBe(2);
    });

    it('leave as a list that a spreadsheet does not run', () => {
      const rows = resultCsv(variance([asset(1, 'LT-1')], [asset(2, 'LT-2', { model: '=1+1', assigned_to: 'Kim "K"' })])).split('\r\n');
      expect(rows[1]).toBe('"LT-2","","laptop","\'=1+1","Kim ""K""","Missing"');
      expect(rows[2]).toContain('"Sighted"');
    });
  });

  describe('its screens', () => {
    let http: HttpTestingController;
    let can: (module: string, level?: string) => boolean;
    const reply = (url: string, data: unknown): void => http.match((r) => r.url === `/api${url}`).forEach((r) => r.flush({ success: true, data, error: null }));

    beforeEach(() => {
      can = () => true;
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(), provideHttpClientTesting(), provideNoopAnimations(), provideRouter([]),
          { provide: AuthService, useValue: { can: (m: string, l?: string) => can(m, l), user: () => null } },
        ],
      });
      http = TestBed.inject(HttpTestingController);
    });

    function overview(sessions: (quarter: string) => StocktakeSession[]): ComponentFixture<StocktakeOverviewComponent> {
      const f = TestBed.createComponent(StocktakeOverviewComponent);
      f.detectChanges();
      reply('/stocktake/sessions', sessions(f.componentInstance.now));
      reply('/inventory/warehouses', [A, B]);
      reply('/inventory/assets', [asset(1, 'LT-1'), asset(2, 'LT-2'), asset(3, 'LT-3', { warehouse: B })]);
      f.detectChanges();
      return f;
    }
    const buttons = (f: ComponentFixture<unknown>): string[] =>
      Array.from((f.nativeElement as HTMLElement).querySelectorAll('.room button')).map((b) => b.textContent!.trim());

    it('add up the quarter, and wait for a result before they say how many are sighted', () => {
      const f = overview((q) => [session(7, A, q, false)]);
      expect(buttons(f)).toEqual(['Continue', 'Start']);
      expect(f.componentInstance.sighted()).toBeNull();
      reply('/stocktake/sessions/7/variance', variance([asset(1, 'LT-1')], [asset(2, 'LT-2')]));
      expect(f.componentInstance.sighted()).toEqual({ seen: 1, held: 3 });
      expect(f.componentInstance.tally()).toEqual({ rooms: 2, open: 1, todo: 1, done: 0 });
    });

    it('explain a count only while there has been none', () => {
      expect((overview(() => []).nativeElement as HTMLElement).textContent).toContain('How a count works');
      expect((overview((q) => [session(7, A, q)]).nativeElement as HTMLElement).textContent).not.toContain('How a count works');
    });

    it('let somebody who may only look see results, and begin nothing', () => {
      can = (_, level) => level !== 'edit';
      expect(buttons(overview((q) => [session(7, A, q, false)]))).toEqual(['See progress']);
    });

    it('begin a count for the quarter that is chosen', fakeAsync(() => {
      const f = overview(() => []);
      const begun: StocktakeSession[] = [];
      f.componentInstance.begin.subscribe((s) => begun.push(s));
      f.componentInstance.quarter.set('2026-Q2');
      f.detectChanges();
      (f.nativeElement as HTMLElement).querySelector<HTMLElement>('.room button')!.click();
      const req = http.expectOne((r) => r.method === 'POST');
      expect(req.request.body).toEqual({ warehouse_id: A.id, quarter: '2026-Q2' });
      req.flush({ success: true, data: session(9, A, '2026-Q2', false), error: null });
      tick();
      expect(begun.map((s) => s.id)).toEqual([9]);
    }));

    function counting(): { f: ComponentFixture<StocktakeCountComponent>; enter: (text: string) => void; answer: () => string } {
      const f = TestBed.createComponent(StocktakeCountComponent);
      f.componentRef.setInput('session', session(7, A, '2026-Q4', false));
      f.detectChanges();
      reply('/stocktake/sessions/7/variance', variance([], [asset(1, 'LT-1', { barcode: '990' }), asset(2, 'LT-2')]));
      f.detectChanges();
      const el = f.nativeElement as HTMLElement;
      return {
        f,
        enter: (text) => {
          f.componentInstance.entry.set(text);
          f.detectChanges();
          el.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }));
        },
        answer: () => {
          tick();
          f.detectChanges();
          return el.querySelector('.answer')!.textContent!.replace(/\s+/g, ' ').trim();
        },
      };
    }
    const SIGHT = '/stocktake/sessions/7/sight';
    const seen = (more: object): object => ({ matched: true, asset: asset(1, 'LT-1'), already_sighted: false, candidates: [], ...more });

    it('send the number behind a barcode, and tell a first sighting from a repeat', fakeAsync(() => {
      const { enter, answer } = counting();
      enter('990');
      const req = http.expectOne(`/api${SIGHT}`);
      expect(req.request.body).toEqual({ heard: 'LT-1', method: 'manual' });
      req.flush({ success: true, data: seen({}), error: null });
      expect(answer()).toBe('LT-1Sighted. Laptop 14');
      enter('LT-1');
      reply(SIGHT, seen({ already_sighted: true }));
      expect(answer()).toBe('LT-1Already sighted. Laptop 14');
      flush();
    }));

    it('say where a number that is not expected here belongs, or that nobody knows it', fakeAsync(() => {
      const { enter, answer } = counting();
      const none = seen({ matched: false, asset: null });
      enter('PC-5');
      reply(SIGHT, none);
      tick();
      reply('/inventory/scan/PC-5', asset(5, 'PC-5', { warehouse: B }));
      expect(answer()).toContain('The inventory has PC-5 in Basement.');
      enter('XX');
      reply(SIGHT, none);
      tick();
      http.expectOne('/api/inventory/scan/XX').flush(null, { status: 404, statusText: 'Not Found' });
      expect(answer()).toContain('No asset has this number.');
      flush();
    }));

    it('say so when a number was not saved', fakeAsync(() => {
      const { enter, answer } = counting();
      enter('LT-2');
      http.expectOne(`/api${SIGHT}`).error(new ProgressEvent('error'));
      expect(answer()).toContain('Not saved.');
      flush();
    }));

    it('finish only when that is confirmed', fakeAsync(() => {
      const { f } = counting();
      const ask = spyOn(window, 'confirm').and.returnValue(false);
      const finish = (f.nativeElement as HTMLElement).querySelector<HTMLElement>('.finish')!;
      finish.click();
      expect(ask.calls.mostRecent().args[0]).toContain('2 assets are not sighted');
      http.expectNone((r) => r.url.endsWith('/close'));
      ask.and.returnValue(true);
      finish.click();
      http.expectOne((r) => r.url.endsWith('/close')).flush({ success: true, data: session(7, A, '2026-Q4'), error: null });
      flush();
    }));
  });
});
