import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RowSort, TicketRow } from '../models';
import { TicketTableComponent } from './ticket-table.component';

function ticket(id: number, over: Partial<TicketRow> = {}): TicketRow {
  return {
    id,
    number: `INC00000${id}`,
    dataset: 'incident',
    opened: '2026-07-12T23:30:00',
    resolved_at: null,
    closed_at: null,
    resolution_hours: null,
    caller: 'A Caller',
    department: 'IT',
    incident_type: '',
    category: '',
    subcategory: '',
    description: `Printer ${id} is jammed`,
    state: 'Closed',
    priority: '',
    assignment_group: '',
    team: 'IT',
    assigned_to: '',
    location: '',
    kind: 'Issue',
    topic: 'Printer Issue',
    family: 'Hardware & Devices',
    application: '',
    label_source: 'rule',
    ...over,
  };
}

@Component({
  standalone: true,
  imports: [TicketTableComponent],
  template: `<app-explore-ticket-table [rows]="rows()" [sort]="sort()" [showPriority]="priority()" [showResolution]="true"
    (sortChange)="sorts.push($event)" (open)="opened.push($event.number)" />`,
})
class HostComponent {
  readonly rows = signal<TicketRow[]>([ticket(1, { resolution_hours: 4.94 }), ticket(2), ticket(3)]);
  readonly sort = signal<RowSort>('-opened');
  readonly priority = signal(false);
  readonly sorts: RowSort[] = [];
  readonly opened: string[] = [];
}

describe('TicketTableComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let el: HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    fixture.detectChanges();
  });

  afterEach(() => el.remove());

  const headers = (): string[] => Array.from(el.querySelectorAll('th')).map((th) => th.textContent!.trim());

  it('renders each ticket with its day, time and description on the second line', () => {
    const first = el.querySelector('tbody.ticket')!;
    const cells = first.querySelectorAll('tr.fields td');
    expect(cells[1].textContent!.trim()).toBe('12 Jul 2026'); // 23:30 stays on its own day
    expect(first.querySelector('tr.desc .time')!.textContent!.trim()).toBe('23:30');
    expect(first.querySelector('tr.desc p')!.textContent!.trim()).toBe('Printer 1 is jammed');
    expect(first.querySelector('td.num')!.textContent!.trim()).toBe('4.9 h');
    expect(el.querySelectorAll('tbody.ticket').length).toBe(3);
  });

  it('shows the priority column only when asked', () => {
    expect(headers()).not.toContain('Priority');
    fixture.componentInstance.priority.set(true);
    fixture.detectChanges();
    expect(headers()).toContain('Priority');
  });

  it('marks the sorted column and toggles Opened between newest and oldest', () => {
    const opened = el.querySelectorAll('th')[1];
    expect(opened.getAttribute('aria-sort')).toBe('descending');
    opened.querySelector<HTMLButtonElement>('button')!.click();
    el.querySelectorAll('th')[2].querySelector<HTMLButtonElement>('button')!.click();
    expect(fixture.componentInstance.sorts).toEqual(['opened', 'topic']);
  });

  it('moves one tab stop with the arrow keys and opens a ticket with Enter', () => {
    const buttons = (): HTMLButtonElement[] => Array.from(el.querySelectorAll<HTMLButtonElement>('.num-btn'));
    expect(buttons().map((b) => b.tabIndex)).toEqual([0, -1, -1]);
    buttons()[0].focus();
    buttons()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(buttons()[1]);
    expect(buttons().map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    buttons()[1].click(); // Enter on a button fires click
    expect(fixture.componentInstance.opened).toEqual(['INC000002']);
  });
});
