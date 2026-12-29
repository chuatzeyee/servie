import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RankRow } from '../models';
import { BarListComponent } from './bar-list.component';

function row(label: string, count: number, over: Partial<RankRow> = {}): RankRow {
  return {
    label, count, prev: null, delta: null, delta_pct: null, issues: count, enquiries: 0,
    share: 0, cls: 'demand', new: false, ...over,
  };
}

const ROWS: RankRow[] = [
  row('Printer Issue', 40, { issues: 30, enquiries: 10, share: 40, prev: 20, delta: 20, delta_pct: 100 }),
  row('Hardware Issue', 30, { share: 30, new: true }),
  row('Account or Password', 20, { share: 20 }),
  row('VPN or Remote Access', 6, { share: 6 }),
  row('Email Issue', 4, { share: 4 }),
];

describe('BarListComponent', () => {
  let fixture: ComponentFixture<BarListComponent>;
  let el: HTMLElement;

  function render(rows: RankRow[], extra: Record<string, unknown> = {}): void {
    fixture = TestBed.createComponent(BarListComponent);
    fixture.componentRef.setInput('label', 'Top topics');
    fixture.componentRef.setInput('rows', rows);
    Object.entries(extra).forEach(([k, v]) => fixture.componentRef.setInput(k, v));
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => TestBed.configureTestingModule({ imports: [BarListComponent] }));

  it('renders one button per shown row with a short accessible label', () => {
    render(ROWS, { limit: 3 });
    const buttons = el.querySelectorAll('button.row');
    expect(buttons.length).toBe(3);
    expect(buttons[0].getAttribute('aria-label')).toBe('Printer Issue: 40 tickets');
    expect(buttons[1].getAttribute('aria-label')).toBe('Hardware Issue: 30 tickets, new this period');
    expect(buttons[0].querySelector('.label')?.getAttribute('title')).toBe('Printer Issue');
    expect(buttons[0].querySelector('.text')?.textContent?.trim()).toBe('Printer Issue');
  });

  it('includes a visually hidden data table with every value', () => {
    render(ROWS, { limit: 3, total: 120 });
    const table = el.querySelector('.sr-only table') as HTMLTableElement;
    expect(table.querySelector('caption')?.textContent?.trim()).toBe('Top topics');
    const head = Array.from(table.querySelectorAll('thead th')).map((t) => t.textContent?.trim());
    expect(head).toEqual(['Rank', 'Label', 'Tickets', 'Issues', 'Enquiries', 'Share', 'Change']);
    const first = Array.from(table.querySelectorAll('tbody tr')[0].children).map((c) => c.textContent?.trim());
    expect(first).toEqual(['1', 'Printer Issue', '40', '30', '10', '40.0%', 'up 100% (+20)']);
    const second = table.querySelectorAll('tbody tr')[1].querySelector('th')?.textContent?.trim();
    expect(second).toBe('Hardware Issue (new)');
    expect(table.querySelector('tfoot')?.textContent).toContain('2 more');
    expect(table.querySelector('tfoot')?.textContent).toContain('30');
    render(ROWS, { showSplit: false, showShare: false, showDelta: false });
    const bare = Array.from(el.querySelectorAll('.sr-only table thead th')).map((t) => t.textContent?.trim());
    expect(bare).toEqual(['Rank', 'Label', 'Tickets']);
    expect(el.querySelector('.sr-only table tfoot')).toBeNull();
  });

  it('adds a tail row when the total exceeds the shown sum', () => {
    render(ROWS, { limit: 3, total: 120 });
    expect(el.querySelector('.tail')?.textContent?.trim()).toBe('2 more: 30 tickets');
    render(ROWS, { total: 100 });
    expect(el.querySelector('.tail')).toBeNull();
  });

  it('flags new rows (a badge without a change column, New in it otherwise) and numbers rows on request', () => {
    render(ROWS, { numbered: true, showDelta: false });
    expect(el.querySelectorAll('.new').length).toBe(1);
    render(ROWS, { numbered: true });
    expect(el.querySelector('button.row .rank')?.textContent?.trim()).toBe('1');
  });

  it('scales bars to the largest shown row and splits issues from enquiries', () => {
    render(ROWS);
    const fills = Array.from(el.querySelectorAll<HTMLElement>('.track')).map((t) => t.style.width);
    expect(fills[0]).toBe('100%');
    expect(fills[2]).toBe('50%');
    const parts = el.querySelectorAll<HTMLElement>('button.row')[0].querySelectorAll<HTMLElement>('.part');
    expect(parts.length).toBe(2);
    expect(parts[0].style.flexGrow).toBe('30');
  });

  it('dims the other rows when another chart highlights one', () => {
    render(ROWS, { highlight: 'Hardware Issue' });
    expect(el.querySelector('.list')?.classList).toContain('focusing');
    expect(el.querySelectorAll('li.lit').length).toBe(1);
  });

  it('emits the label of the picked row', () => {
    render(ROWS);
    const picked: string[] = [];
    fixture.componentInstance.pick.subscribe((v) => picked.push(v));
    (el.querySelectorAll('button.row')[1] as HTMLButtonElement).click();
    expect(picked).toEqual(['Hardware Issue']);
  });

  it('renders nothing for zero rows and no NaN for zero counts', () => {
    render([]);
    expect(el.querySelector('button')).toBeNull();
    expect(el.querySelector('ol')).toBeNull();
    expect(el.querySelector('table')).toBeNull();
    render([row('Nothing', 0)], { total: 0 });
    expect(el.innerHTML).not.toContain('NaN');
    expect(el.querySelector('.tail')).toBeNull();
  });
});
