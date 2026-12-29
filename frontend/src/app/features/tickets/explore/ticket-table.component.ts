import { ChangeDetectionStrategy, Component, ElementRef, computed, input, output, signal, viewChild } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowUp, lucideArrowUpDown } from '@ng-icons/lucide';
import { RowSort, TicketRow } from '../models';
import { TextPart, formatDuration, highlightParts, splitStamp } from './explore-format';

export type ColumnId = 'number' | 'opened' | 'topic' | 'kind' | 'application' | 'team' | 'state' | 'priority' | 'resolution';

interface Column {
  id: ColumnId;
  label: string;
  /** Sort orders this column cycles through on click; empty = not sortable. */
  sorts: readonly RowSort[];
  numeric?: boolean;
}

const COLUMNS: readonly Column[] = [
  { id: 'number', label: 'Number', sorts: ['number'] },
  { id: 'opened', label: 'Opened', sorts: ['-opened', 'opened'] },
  { id: 'topic', label: 'Topic', sorts: ['topic'] },
  { id: 'kind', label: 'Kind', sorts: [] },
  { id: 'application', label: 'Application', sorts: [] },
  { id: 'team', label: 'Team', sorts: [] },
  { id: 'state', label: 'State', sorts: [] },
  { id: 'priority', label: 'Priority', sorts: [] },
  { id: 'resolution', label: 'Time to resolve', sorts: ['-resolution'], numeric: true },
];

/** Shown for a blank field, the same word the drawer uses. */
export const NOT_SET = 'Not set';
/** Rows after this many appear at once; the first ones fade up in a short stagger. */
const STAGGERED = 12;

export const SORT_LABELS: Record<RowSort, string> = {
  '-opened': 'newest first',
  opened: 'oldest first',
  number: 'by number',
  topic: 'by topic',
  '-resolution': 'slowest to resolve first',
};

interface RowView {
  row: TicketRow;
  day: string;
  time: string;
  resolve: string;
  topic: TextPart[];
  desc: TextPart[];
}

/**
 * The ticket list: one <tbody> per ticket: fields, then a second line with the opening time under the
 * date and the clamped description under the topic. In a narrow results card the same markup lays out
 * as cards (one column on phones, two on tablets), so focus and keys work the same everywhere.
 * Row focus is a roving tab stop on the number button: Up/Down/Home/End move it, Enter opens the ticket.
 */
@Component({
  selector: 'app-explore-ticket-table',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideArrowUp, lucideArrowUpDown })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <table #table [class.busy]="busy()" [attr.aria-busy]="busy()" (keydown)="onKey($event)">
      <caption class="visually-hidden">Tickets, {{ sortLabel() }}. Use the arrow keys to move between tickets and Enter to open one.</caption>
      <colgroup>@for (c of columns(); track c.id) {<col [class]="'col-' + c.id" />}</colgroup>
      <thead>
        <tr>
          @for (c of columns(); track c.id) {
            <th scope="col" [class.num]="c.numeric" [attr.aria-sort]="ariaSort(c)">
              @if (c.sorts.length) {
                <button type="button" class="sort" [class.on]="isSorted(c)" (click)="toggleSort(c)">
                  {{ c.label }}
                  <ng-icon [name]="isSorted(c) ? 'lucideArrowUp' : 'lucideArrowUpDown'" size="13"
                    [class.down]="ariaSort(c) === 'descending'" />
                </button>
              } @else {
                {{ c.label }}
              }
            </th>
          }
        </tr>
      </thead>
      @for (v of view(); track v.row.id; let i = $index) {
        <tbody class="ticket" [class.current]="i === current()" [class.late]="i >= staggered" [style.--i]="i"
          [class.open]="v.row.id === openId()" [attr.aria-current]="v.row.id === openId() ? 'true' : null"
          (click)="open.emit(v.row)">
          <tr class="fields">
            <td class="c-number"><button type="button" class="num-btn" [tabindex]="i === current() ? 0 : -1" [attr.data-index]="i"
              [attr.aria-label]="'Open ticket ' + v.row.number" (focus)="focused.set(i)">{{ v.row.number }}</button></td>
            <td class="mono c-day">{{ v.day }}</td>
            <td class="clip strong c-topic" [title]="v.row.topic">@for (p of v.topic; track $index) {@if (p.hit) {<mark>{{ p.text }}</mark>} @else {<span>{{ p.text }}</span>}}</td>
            @if (show().kind) {<td class="meta"><span class="kind" [class.issue]="v.row.kind === 'Issue'">{{ v.row.kind }}</span></td>}
            @if (show().application) {
              <td class="clip meta" [class.blank]="!v.row.application" [title]="v.row.application">{{ v.row.application || notSet }}</td>
            }
            @if (show().team) {<td class="clip meta" [class.blank]="!v.row.team" [title]="v.row.team">{{ v.row.team || notSet }}</td>}
            @if (show().state) {<td class="clip meta" [class.blank]="!v.row.state" [title]="v.row.state">{{ v.row.state || notSet }}</td>}
            @if (show().priority) {
              <td class="clip meta" [class.blank]="!v.row.priority" [title]="v.row.priority">{{ v.row.priority || notSet }}</td>
            }
            @if (show().resolution) {<td class="num mono meta res" [class.blank]="v.row.resolution_hours === null">{{ v.resolve }}</td>}
          </tr>
          <tr class="desc">
            <td class="c-pad"></td>
            <td class="mono time">{{ v.time }}</td>
            <td class="c-desc" [attr.colspan]="columns().length - 2"><p [title]="v.row.description">@if (v.row.description) {@for (p of v.desc; track $index) {@if (p.hit) {<mark>{{ p.text }}</mark>} @else {<span>{{ p.text }}</span>}}} @else {No description}</p></td>
          </tr>
        </tbody>
      }
    </table>
  `,
  styles: `
    :host { display: block; }
    table { width: 100%; border-collapse: separate; border-spacing: 0; table-layout: fixed; transition: opacity var(--dur-2, 240ms) var(--ease-out, ease-out); }
    table.busy { opacity: 0.6; transition-delay: 180ms; }
    .col-number { width: 120px; }
    .col-opened { width: 112px; }
    .col-kind { width: 88px; }
    .col-team { width: 96px; }
    .col-application { width: 16%; }
    .col-state { width: 144px; }
    .col-resolution { width: 136px; }
    .col-priority { width: 108px; }
    @media (min-width: 1600px) { .col-application { width: 20%; } }
    th {
      position: sticky; top: var(--ta-sticky-top, 0px); z-index: 2;
      padding: 10px 12px; border-bottom: 1px solid var(--line); text-align: left; white-space: nowrap; background: var(--well);
      font-size: var(--t-label); font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--ink-3);
    }
    th:first-child, td:first-child { padding-left: var(--s4); }
    th:last-child, td:last-child { padding-right: var(--s4); }
    th.num, td.num { text-align: right; }
    .sort {
      display: inline-flex; align-items: center; gap: 4px; margin: -4px -6px; padding: 4px 6px; border: 0; border-radius: 6px;
      background: transparent; color: inherit; font: inherit; letter-spacing: inherit; text-transform: inherit; cursor: pointer;
      transition: color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .sort:active { transform: scale(0.97); }
    .sort.on { color: var(--ink); }
    .sort ng-icon { opacity: 0.7; transition: transform var(--dur-2, 240ms) var(--ease-out, ease-out); }
    .sort ng-icon.down { transform: rotate(180deg); }
    td { padding: 0 12px; font-size: var(--t-small); color: var(--ink-2); vertical-align: baseline; }
    .fields td { padding-top: 11px; }
    .desc td { padding-bottom: 11px; border-bottom: 1px solid var(--line-soft); }
    .desc p { margin: 3px 0 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; color: var(--ink-3); font-size: var(--t-small); line-height: 1.45; }
    mark { padding: 0 1px; border-radius: 3px; background: var(--duty-tint); color: var(--ink); }
    .ticket { cursor: pointer; scroll-margin-top: 48px; scroll-margin-bottom: 12px; transition: background var(--dur-1, 140ms) var(--ease-out, ease-out); }
    .ticket.current:focus-within, .ticket.open { background: var(--raise); }
    .ticket:active { background: var(--raise); }
    .clip { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .strong { color: var(--ink); font-weight: 500; }
    .mono { font-family: var(--font-mono); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .time { color: var(--ink-3); vertical-align: top; padding-top: 3px; }
    .blank { color: var(--ink-3); }
    .num-btn { padding: 0; border: 0; background: transparent; color: var(--duty-hover); cursor: pointer; font-family: var(--font-mono); font-size: var(--t-small); font-weight: 600; }
    .num-btn:focus-visible { outline: 2px solid var(--ring); outline-offset: 3px; border-radius: 4px; }
    .kind::before { content: ''; display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; vertical-align: 1px; background: var(--c-enquiry); }
    .kind.issue::before { background: var(--c-issue); }
    @media (hover: hover) {
      .sort:hover { color: var(--ink); background: var(--raise); }
      .ticket:hover { background: var(--raise); }
      .ticket:hover .desc p, .ticket:focus-within .desc p { color: var(--ink-2); }
      .num-btn:hover { text-decoration: underline; }
    }
    @media (prefers-reduced-motion: no-preference) {
      .ticket:not(.late) { animation: row-in 180ms var(--ease-out, ease-out) both; animation-delay: calc(var(--i, 0) * 15ms); }
    }
    @keyframes row-in { from { opacity: 0; transform: translateY(4px); } }

    @media (pointer: coarse) { .num-btn { min-height: 44px; } }

    /* narrow results card: each ticket becomes a card (number and date, topic, description, meta chips) */
    @container results (max-width: 859px) {
      table { display: block; table-layout: auto; }
      colgroup, thead { display: none; }
      tr { display: contents; }
      .ticket { display: flex; flex-wrap: wrap; align-items: baseline; align-content: flex-start; gap: 6px 8px; padding: 14px 16px; border-bottom: 1px solid var(--line-soft); }
      .ticket td { display: block; padding: 0; border: 0; }
      .ticket .c-pad { display: none; }
      .ticket .c-number { order: 1; flex: 1 1 auto; }
      .ticket .c-day { order: 2; color: var(--ink-3); }
      .ticket .time { order: 3; padding: 0; }
      .ticket .c-topic {
        order: 4; flex: 1 1 100%; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        white-space: normal; font-size: 15px; line-height: 1.4;
      }
      .ticket .c-desc { order: 5; flex: 1 1 100%; min-width: 0; }
      .desc p { margin: 0; white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
      .ticket .meta { order: 6; max-width: 100%; margin-top: 4px; padding: 3px 9px; border: 1px solid var(--line); border-radius: 999px; font-size: 12px; color: var(--ink-2); }
      .ticket .meta.blank { display: none; }
      .res::before { content: 'Resolved in '; font-family: var(--font-ui); }
      .num-btn { min-height: 0; font-size: 13.5px; }
    }
    @container results (min-width: 600px) and (max-width: 859px) {
      table { display: grid; grid-template-columns: 1fr 1fr; }
      .ticket:nth-of-type(odd) { border-right: 1px solid var(--line-soft); }
    }
  `,
})
export class TicketTableComponent {
  readonly rows = input.required<TicketRow[]>();
  readonly sort = input.required<RowSort>();
  readonly showTeam = input(false);
  readonly showPriority = input(false);
  readonly showResolution = input(false);
  /** Columns that would repeat one value on every row (their filter is set). */
  readonly hidden = input<readonly ColumnId[]>([]);
  /** The search, marked in topics and descriptions. */
  readonly query = input('');
  /** The ticket open in the drawer. */
  readonly openId = input<number | null>(null);
  readonly busy = input(false);
  readonly sortChange = output<RowSort>();
  readonly open = output<TicketRow>();

  protected readonly notSet = NOT_SET;
  protected readonly staggered = STAGGERED;
  protected readonly focused = signal(0);
  /** The row holding the tab stop, kept inside the current page. */
  protected readonly current = computed(() => Math.min(this.focused(), Math.max(0, this.rows().length - 1)));
  private readonly table = viewChild.required<ElementRef<HTMLTableElement>>('table');

  protected readonly columns = computed(() => {
    const off = new Set<ColumnId>(this.hidden());
    if (!this.showTeam()) off.add('team');
    if (!this.showPriority()) off.add('priority');
    if (!this.showResolution()) off.add('resolution');
    return COLUMNS.filter((c) => !off.has(c.id));
  });
  protected readonly show = computed(() => {
    const ids = new Set(this.columns().map((c) => c.id));
    return {
      kind: ids.has('kind'),
      application: ids.has('application'),
      team: ids.has('team'),
      state: ids.has('state'),
      priority: ids.has('priority'),
      resolution: ids.has('resolution'),
    };
  });

  protected readonly view = computed<RowView[]>(() => {
    const q = this.query();
    return this.rows().map((row) => {
      const stamp = splitStamp(row.opened);
      return {
        row,
        day: stamp?.day ?? '-',
        time: stamp?.time ?? '',
        resolve: formatDuration(row.resolution_hours),
        topic: highlightParts(row.topic, q),
        desc: highlightParts(row.description, q),
      };
    });
  });

  protected readonly sortLabel = computed(() => SORT_LABELS[this.sort()]);

  /** Move the row tab stop (and focus, unless the drawer holds it); the parent calls this from the search box and the drawer. */
  focusRow(index: number, moveFocus = true): void {
    const count = this.rows().length;
    if (!count) return;
    const i = Math.min(Math.max(index, 0), count - 1);
    this.focused.set(i);
    const button = this.table().nativeElement.querySelector<HTMLButtonElement>(`button[data-index="${i}"]`);
    // focus without the browser's own jump, then reveal the row below the sticky header
    if (moveFocus) button?.focus({ preventScroll: true });
    button?.closest('tbody')?.scrollIntoView?.({ block: 'nearest' });
  }

  protected onKey(event: KeyboardEvent): void {
    if (!(event.target instanceof HTMLElement) || !event.target.classList.contains('num-btn')) return;
    const moves: Record<string, number> = {
      ArrowDown: this.current() + 1,
      ArrowUp: this.current() - 1,
      Home: 0,
      End: this.rows().length - 1,
    };
    const next = moves[event.key];
    if (next === undefined) return;
    event.preventDefault();
    this.focusRow(next);
  }

  protected isSorted(c: Column): boolean {
    return c.sorts.includes(this.sort());
  }

  protected ariaSort(c: Column): 'ascending' | 'descending' | null {
    if (!this.isSorted(c)) return null;
    return this.sort().startsWith('-') ? 'descending' : 'ascending';
  }

  protected toggleSort(c: Column): void {
    const at = c.sorts.indexOf(this.sort());
    const next = c.sorts[(at + 1) % c.sorts.length];
    if (next !== this.sort()) this.sortChange.emit(next);
  }
}
