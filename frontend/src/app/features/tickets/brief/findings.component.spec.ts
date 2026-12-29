import { TestBed } from '@angular/core/testing';
import { Finding, TicketFilters } from '../models';
import { FindingsComponent } from './findings.component';

const FINDINGS: Finding[] = [
  { id: 's', kind: 'stale', severity: 'warn', text: 'No incident data after 13 Jul. Upload the latest export', filter: null },
  { id: 'r', kind: 'riser', severity: 'notable', text: 'Printer Issue rose to 9 (+6)', filter: { topic: 'Printer Issue' } },
];

function create(findings: Finding[]) {
  const fixture = TestBed.createComponent(FindingsComponent);
  const picked: TicketFilters[] = [];
  fixture.componentInstance.pick.subscribe((f) => picked.push(f));
  fixture.componentRef.setInput('findings', findings);
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, picked };
}

describe('FindingsComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [FindingsComponent] }));

  it('lists findings in order with a severity and an icon', () => {
    const { el } = create(FINDINGS);
    const items = Array.from(el.querySelectorAll('li'));
    expect(items.map((li) => li.textContent?.trim())).toEqual([FINDINGS[0].text, FINDINGS[1].text]);
    expect(items[0].classList).toContain('warn');
    expect(items.every((li) => li.querySelector('ng-icon') !== null)).toBeTrue();
  });

  it('opens Explore with the finding filter when the finding has one', () => {
    const { el, picked } = create(FINDINGS);
    expect(el.querySelectorAll('button').length).toBe(1);
    (el.querySelector('button') as HTMLButtonElement).click();
    expect(picked).toEqual([{ topic: 'Printer Issue' }]);
  });

  it('opens Explore for the whole period from a volume finding', () => {
    const volume: Finding = { id: 'v', kind: 'volume', severity: 'info', text: 'Tickets up 12% (560 vs 500)', filter: null };
    const { el, picked } = create([volume]);
    (el.querySelector('button') as HTMLButtonElement).click();
    expect(picked).toEqual([{}]);
  });

  it('says nothing unusual happened when there are no findings', () => {
    const { el } = create([]);
    expect(el.textContent?.trim()).toBe('Nothing unusual this period.');
  });
});
