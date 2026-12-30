import { ApplicationRef, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { TicketImportComponent } from './ticket-import.component';

const PREVIEW = {
  headers: ['Key', 'Summary'], matches: { number: 'Key', description: 'Summary' }, sample: [['1', 'VPN']], rows: 1, dates: {},
  date_order: 'iso', dataset: 'incident', remembered: false, remembered_order: null, other_sheets: [],
};
const RECEIPT = {
  dataset: 'incident', rows: 1, new: 1, updated: 0, first_opened: null, last_opened: null, ignored_columns: [], unparsed_dates: 0,
  unclassified: 0, has_resolution: false, has_priority: false, has_notes: false, month: null, skipped_rows: 2,
};

describe('TicketImportComponent', () => {
  let http: HttpTestingController;

  function open() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    const f = TestBed.createComponent(TicketImportComponent);
    f.detectChanges();
    http.expectOne('/api/tickets/import/systems').flush({ success: true, data: [
      { key: 'zendesk', name: 'Zendesk', logo: null }, { key: 'other', name: 'Another system', logo: null }] });
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const input = () => el.querySelector<HTMLInputElement>('input[type=file]')!;
    const choose = (file: File): void => {
      const box = new DataTransfer();
      box.items.add(file);
      input().files = box.files;
      input().dispatchEvent(new Event('change'));
      f.detectChanges();
    };
    const pick = (i: number): void => {
      el.querySelectorAll<HTMLButtonElement>('app-system-picker button')[i].click();
      f.detectChanges();
    };
    const text = () => el.textContent!.replace(/\s+/g, ' ');
    return { f, el, choose, pick, text };
  }

  afterEach(() => http.verify());

  it('goes from the system to the file, the match and the receipt', () => {
    const { f, el, choose, pick, text } = open();
    let uploads = 0;
    f.componentInstance.uploaded.subscribe(() => uploads++);
    expect(el.querySelector('.choose')).toBeNull();
    pick(0);
    choose(new File(['x'], 'a.csv'));
    const inspect = http.expectOne('/api/tickets/import/inspect');
    expect((inspect.request.body as FormData).get('system')).toBe('zendesk');
    inspect.flush({ success: true, data: PREVIEW });
    f.detectChanges();
    http.expectNone('/api/tickets/upload'); // nothing is imported before it is confirmed

    el.querySelector<HTMLButtonElement>('button.go')!.click();
    f.detectChanges();
    const body = http.expectOne('/api/tickets/upload');
    const form = body.request.body as FormData;
    expect([form.get('system'), form.get('mapping'), form.get('dataset'), form.has('date_order')])
      .toEqual(['zendesk', '{"number":"Key","description":"Summary"}', 'incident', false]);
    body.flush({ success: true, data: { filename: 'a.csv', receipt: RECEIPT } });
    f.detectChanges();
    expect(uploads).toBe(1);
    expect(text()).toContain('2 rows without a ticket number left out');

    el.querySelector<HTMLButtonElement>('.again')!.click();
    f.detectChanges();
    expect(el.querySelector('app-system-picker')).not.toBeNull();
  });

  it('moves the focus to what comes next, so that it is never lost with the button that was pressed', () => {
    const { f, el, choose, pick } = open();
    document.body.append(f.nativeElement);
    const seen = spyOn(HTMLElement.prototype, 'scrollIntoView');
    f.autoDetectChanges(); // as in the app
    pick(0);
    expect((seen.calls.mostRecent().object as HTMLElement).className).toContain('choose');
    choose(new File(['x'], 'a.csv'));
    http.expectOne('/api/tickets/import/inspect').flush({ success: true, data: PREVIEW });
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button.go')!.click();
    http.expectOne('/api/tickets/upload').flush({ success: true, data: { filename: 'a.csv', receipt: RECEIPT } });
    f.detectChanges();
    TestBed.inject(ApplicationRef).tick();
    expect(document.activeElement).toBe(el.querySelector('.lead'));
    el.querySelector<HTMLButtonElement>('.again')!.click();
    f.detectChanges();
    TestBed.inject(ApplicationRef).tick();
    expect(document.activeElement).toBe(el.querySelector('[aria-pressed=true]'));
    f.nativeElement.remove();
  });

  it('says why a file was refused and keeps the system chosen', () => {
    const { f, el, choose, pick } = open();
    pick(1);
    choose(new File(['x'], 'a.csv'));
    http.expectOne('/api/tickets/import/inspect').flush({ detail: 'This file is empty' }, { status: 400, statusText: 'Bad' });
    f.detectChanges();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('This file is empty');
    expect(el.querySelector('[aria-pressed=true]')!.textContent).toContain('Another system');
  });

  it('refuses another kind of file without sending it', () => {
    const { el, choose, pick } = open();
    pick(0);
    choose(new File(['x'], 'a.pdf'));
    http.expectNone('/api/tickets/import/inspect');
    expect(el.querySelector('[role=alert]')!.textContent).toContain('.xlsx or .csv');
  });

  it('keeps the match on screen when the import is refused', () => {
    const { f, el, choose, pick } = open();
    pick(0);
    choose(new File(['x'], 'a.csv'));
    http.expectOne('/api/tickets/import/inspect').flush({ success: true, data: PREVIEW });
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button.go')!.click();
    http.expectOne('/api/tickets/upload').flush({ detail: 'No tickets in this file' }, { status: 422, statusText: 'Bad' });
    f.detectChanges();
    expect(el.querySelector('app-column-match [role=alert]')!.textContent).toContain('No tickets in this file');
  });

  it('shows how far the rows are in the place of the buttons', () => {
    const { f, el, choose, pick } = open();
    const progress = signal<{ sent: number; all: number } | null>(null);
    Object.assign(f.componentInstance, { progress });
    pick(0);
    choose(new File(['x'], 'a.csv'));
    http.expectOne('/api/tickets/import/inspect').flush({ success: true, data: PREVIEW });
    f.detectChanges();
    el.querySelector<HTMLButtonElement>('button.go')!.click();
    progress.set({ sent: 500, all: 2000 });
    f.detectChanges();
    const bar = el.querySelector('app-column-match [role=progressbar]')!;
    expect([bar.getAttribute('aria-valuenow'), bar.getAttribute('aria-valuemax')]).toEqual(['500', '2000']);
    expect((bar.firstElementChild as HTMLElement).style.transform).toBe('scaleX(0.25)');
    expect(el.querySelector('.actions')!.checkVisibility()).toBeFalse();
    http.expectOne('/api/tickets/upload').flush({ detail: 'No' }, { status: 422, statusText: 'Bad' });
    f.detectChanges();
    expect(el.querySelector('[role=progressbar]')).toBeNull();
  });
});
