import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideLock, lucideSearch } from '@ng-icons/lucide';
import { ExclusionsStore } from '../state/exclusions-store';
import { rangeLabel } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { fmtInt } from './chart-math';

/**
 * Pick the excluded topics: a search box over every topic of the shown period, the excluded
 * ones first (ticked), then the rest by tickets, biggest first. A tick saves at once, for every
 * page (ExclusionsStore). Used in the filter bar's popover and sheet, and in Settings.
 */
@Component({
  selector: 'tk-topic-picker',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideLock, lucideSearch })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="picker">
      <label class="search">
        <ng-icon name="lucideSearch" size="15" aria-hidden="true" />
        <input type="search" placeholder="Find a topic" aria-label="Find a topic" [value]="q()" (input)="q.set($any($event.target).value)" />
      </label>
      <div class="cols" aria-hidden="true"><span>Topic</span><span>Tickets, {{ period() }}</span></div>
      <ul class="list" [style.max-height.px]="height()">
        @for (c of shown(); track c.label) {
          <li>
            <label class="row" [class.on]="c.excluded">
              <input type="checkbox" [checked]="c.excluded" [disabled]="!ex.canEdit() || ex.busy()" (change)="ex.toggle(c.label)" />
              <span class="name">{{ c.label }}</span>
              <span class="n mono">{{ fmt(c.count) }}</span>
            </label>
          </li>
        } @empty {
          <li class="none">{{ q() ? 'No topic matches.' : 'No topics this period.' }}</li>
        }
      </ul>
      @if (more()) {<p class="more">Showing the biggest {{ limit() }}; search to find the rest.</p>}
      @if (!ex.canEdit()) {<p class="ro"><ng-icon name="lucideLock" size="13" aria-hidden="true" />Read only. Managers can change this.</p>}
      @if (ex.error()) {<p class="err" role="alert">{{ ex.error() }}</p>}
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .picker { display: flex; flex-direction: column; gap: var(--s2); }
    .search {
      display: flex; align-items: center; gap: var(--s2); height: var(--ta-ctl-h); padding: 0 var(--s3);
      border: 1px solid var(--line); border-radius: var(--ta-ctl-r); background: var(--inset); color: var(--ink-3);
      box-shadow: var(--neu-inset); transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .search:focus-within { border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .search input { flex: 1; min-width: 0; border: 0; outline: 0; background: none; color: var(--ink); font: inherit; font-size: var(--t-small); }
    .cols {
      display: flex; justify-content: space-between; gap: var(--s3); padding: var(--s1) var(--s2) 0; color: var(--ink-3);
      font-size: 11px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase;
    }
    .list { margin: 0; padding: 0; overflow-y: auto; list-style: none; overscroll-behavior: contain; }
    .row {
      display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: var(--s3); min-height: 38px;
      padding: 6px var(--s2); border-radius: var(--r1); cursor: pointer; transition: background var(--dur-1) var(--ease-out);
    }
    @media (hover: hover) { .row:hover { background: var(--raise); } }
    .row input { width: 16px; height: 16px; margin: 0; accent-color: var(--duty); cursor: inherit; }
    .row:has(input:disabled) { cursor: default; }
    .name { color: var(--ink-2); font-size: var(--t-small); line-height: 1.35; }
    .row.on .name { color: var(--ink); font-weight: 600; }
    .n { color: var(--ink-3); font-size: 12px; font-variant-numeric: tabular-nums; }
    .none, .more, .ro { margin: 0; padding: var(--s1) var(--s2); color: var(--ink-3); font-size: 12.5px; line-height: 1.45; }
    .ro { display: inline-flex; align-items: center; gap: 6px; }
    .err { margin: 0; padding: 0 var(--s2); color: var(--danger); font-size: var(--t-small); }
  `,
})
export class TopicPickerComponent {
  protected readonly ex = inject(ExclusionsStore);
  private readonly tickets = inject(TicketsStore);
  /** Rows shown before searching, and the list's height before it scrolls. */
  readonly limit = input(60);
  readonly height = input(320);

  protected readonly q = signal('');
  protected readonly period = computed(() => rangeLabel(this.tickets.range()));
  private readonly hits = computed(() => {
    const q = this.q().trim().toLowerCase();
    return q ? this.ex.choices().filter((c) => c.label.toLowerCase().includes(q)) : this.ex.choices();
  });
  protected readonly shown = computed(() => this.hits().slice(0, this.limit()));
  protected readonly more = computed(() => this.hits().length > this.limit());

  constructor() {
    // the list once, and the topics again whenever the period or scope changes
    effect(() => {
      this.tickets.view();
      untracked(() => this.ex.loadTopics());
    });
  }

  protected fmt(n: number): string {
    return fmtInt(n);
  }
}
