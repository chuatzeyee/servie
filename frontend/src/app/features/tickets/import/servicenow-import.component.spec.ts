import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { OrgProfileService } from '../../../core/org-profile.service';
import { SERVICENOW_ORIGIN, WITH_SERVICENOW } from '../../../core/ticket-system.testing';
import { TicketsApi } from '../data/tickets-api';
import { UploadReceipt } from '../models';
import { ServiceNowImportComponent, receiptLine } from './servicenow-import.component';

const receipt = (over: Partial<UploadReceipt>): UploadReceipt => ({
  dataset: 'incident', rows: 10, new: 2, updated: 8, first_opened: null, last_opened: null, ignored_columns: [],
  unparsed_dates: 0, unclassified: 0, has_resolution: true, has_priority: true, has_notes: true, month: null, ...over,
});

describe('ServiceNowImportComponent', () => {
  const realOpener = Object.getOwnPropertyDescriptor(window, 'opener');
  let uploaded: string[];

  beforeEach(() => {
    uploaded = [];
    Object.defineProperty(window, 'opener', { value: window, configurable: true }); // messages come from "the opener"
    const api = {
      sources: () => of({ datasets: [], batches: [] }),
      backfill: () => of({ jobs: [{ dataset: 'incident', table: 'incident', month: '2025-09', from: '2025-09-01', to: '2025-10-01' }], left: 30 }),
      upload: (f: File) => {
        uploaded.push(f.name);
        const month = f.name.includes('-month-') ? '2025-09' : null;
        return of({ receipt: receipt({ dataset: f.name.includes('survey') ? 'survey' : 'incident', month }) });
      },
    };
    TestBed.configureTestingModule({
      imports: [ServiceNowImportComponent],
      providers: [WITH_SERVICENOW, provideRouter([]), { provide: TicketsApi, useValue: api }, { provide: OrgProfileService, useValue: { profile: signal({ timezone: 'Pacific/Kiritimati', fy_start_month: 4 }) } }],
    });
  });

  afterEach(() => {
    if (realOpener) Object.defineProperty(window, 'opener', realOpener);
  });

  const post = (data: unknown): void => {
    window.dispatchEvent(new MessageEvent('message', { data, origin: SERVICENOW_ORIGIN, source: window }));
  };
  const settle = async (fixture: { detectChanges(): void; whenStable(): Promise<unknown> }): Promise<void> => {
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 0));
      await fixture.whenStable();
      fixture.detectChanges();
    }
  };

  it('shows progress, uploads each file as it arrives, and sums up when the bookmark is done', async () => {
    const fixture = TestBed.createComponent(ServiceNowImportComponent);
    await settle(fixture);
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('and 1 past export to fill in older tickets');

    post({ type: 'svcland-progress', text: 'Exporting incident-since-2026-10-29 from ServiceNow (1 of 4)' });
    await settle(fixture);
    expect(el.querySelector('.now')?.textContent).toContain('(1 of 4)...');

    const blob = new Blob(['PK']);
    post({ type: 'svcland-files', files: [{ name: 'servicenow-incident-since-2026-10-29.xlsx', blob }], notes: [] });
    post({ type: 'svcland-files', files: [{ name: 'servicenow-survey-since-2026-10-29.xlsx', blob }], notes: [] });
    post({ type: 'svcland-note', text: 'ServiceNow did not export incident-month-2025-08 (no answer in 5 minutes).' });
    post({ type: 'svcland-files', files: [{ name: 'servicenow-incident-month-2025-09.xlsx', blob }], notes: [] });
    post({ type: 'svcland-done' });
    await settle(fixture);

    expect(uploaded).toEqual([
      'servicenow-incident-since-2026-10-29.xlsx', 'servicenow-survey-since-2026-10-29.xlsx', 'servicenow-incident-month-2025-09.xlsx',
    ]);
    const text = el.textContent ?? '';
    expect(text).toContain('Incidents, Sep 2025: 10 rows uploaded');
    expect(text).toContain('incident-month-2025-08 (no answer in 5 minutes). The next click tries it again.');
    expect(text).toContain('29 past exports are still to come');
    expect(text).not.toContain('out of date');
    expect(el.querySelector('.now')).toBeNull();
  });

  it("counts the days back from today in the organisation's zone", async () => {
    const day = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
    const kiritimati = (): string => day(Date.now() + (14 - 14 * 24) * 3_600_000); // UTC+14, 14 days back
    const before = kiritimati();
    const fixture = TestBed.createComponent(ServiceNowImportComponent);
    await settle(fixture);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect([before, kiritimati()].some((d) => text.includes(`updated since ${d}`))).toBeTrue();
  });

  it('names survey answers and months in the receipt', () => {
    expect(receiptLine(receipt({ dataset: 'survey', rows: 25, new: 25, updated: 0 }))).toBe('Survey answers: 25 rows uploaded, 25 new and 0 updated answers.');
  });
});
