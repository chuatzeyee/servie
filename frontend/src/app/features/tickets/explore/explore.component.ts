import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDownUp, lucideDownload, lucideLoaderCircle } from '@ng-icons/lucide';
import { CountUpDirective } from '../../../core/count-up.directive';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { RowQuery, RowSort, Scope, TicketRow } from '../models';
import { formatDay } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { fmtInt } from '../ui/chart-math';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { BreakdownsComponent } from './breakdowns.component';
import { emptyReason } from './explore-format';
import { FilterChipsComponent } from './filter-chips.component';
import { LoadErrorComponent } from './load-error.component';
import { PagerComponent } from './pager.component';
import { TicketDrawerComponent } from './ticket-drawer.component';
import { ColumnId, TicketTableComponent } from './ticket-table.component';

const DATASET_NOUN: Record<Scope, string> = { '': '', interaction: 'walk-up ', incident: 'incident ' };
const SKELETON_ROWS = [1, 2, 3, 4, 5, 6];
/** Filters whose column would repeat one value on every row. */
const FILTER_COLUMNS: readonly ColumnId[] = ['kind', 'application', 'team', 'state', 'priority'];
const SORT_OPTIONS: readonly { value: RowSort; label: string }[] = [
  { value: '-opened', label: 'Newest first' },
  { value: 'opened', label: 'Oldest first' },
  { value: 'number', label: 'By number' },
  { value: 'topic', label: 'By topic' },
  { value: '-resolution', label: 'Slowest to resolve' },
];

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Root-cause digging: filters, cross-filter breakdowns, the ticket list and the ticket drawer. */
@Component({
  selector: 'app-tickets-explore',
  standalone: true,
  imports: [
    NgIcon, CountUpDirective, EmptyStateComponent, BreakdownsComponent, FilterChipsComponent, LoadErrorComponent,
    PagerComponent, RouterLink, TicketDrawerComponent, TicketTableComponent,
  ],
  providers: [provideIcons({ lucideArrowDownUp, lucideDownload, lucideLoaderCircle })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onDocumentKey($event)', '[style.--ex-top.px]': 'stickyTop()' },
  template: `
    <div class="explore">
      <app-explore-filter-chips (keydown.arrowdown)="enterTable($event)" />
      @if (store.view().q) {
        <p class="note enter-fade">
          <span>Rankings cover the filters, not the search “{{ store.view().q }}”.</span>
          <button type="button" class="link" [attr.aria-expanded]="showRanks()" (click)="showRanks.set(!showRanks())">
            {{ showRanks() ? 'Hide rankings' : 'Show rankings' }}</button>
        </p>
      }
      @if (!store.view().q || showRanks()) {<app-explore-breakdowns />}

      <section #results class="results" aria-labelledby="results-h">
        <header class="head">
          <h2 id="results-h">
            <span class="title">
              @if (total() !== null) {<span class="count" [appCountUp]="total()"></span> {{ total() === 1 ? 'ticket' : 'tickets' }}}
              @else {Tickets}
            </span>
            <span class="ctx">{{ store.rangeLabel() }}</span>
          </h2>
          <div class="tools">
            <label class="sort-pick">
              <ng-icon name="lucideArrowDownUp" size="15" aria-hidden="true" />
              <span class="visually-hidden">Sort tickets</span>
              <select (change)="setSort($any($event.target).value)">
                @for (o of sortOptions(); track o.value) {<option [value]="o.value" [selected]="o.value === store.view().sort">{{ o.label }}</option>}
              </select>
            </label>
            <button type="button" class="btn export" [disabled]="exporting() || !total()" (click)="exportView()"
              [attr.aria-label]="exporting() ? 'Exporting' : 'Export view as Excel'">
              <ng-icon [name]="exporting() ? 'lucideLoaderCircle' : 'lucideDownload'" size="16" [class.spin]="exporting()" />
              <span class="export-label">{{ exporting() ? 'Exporting' : 'Export view (.xlsx)' }}</span>
            </button>
            @if (total()) {
              <app-explore-pager class="top" label="Pages, top" [page]="store.view().page" [limit]="store.view().limit" [total]="total()!"
                [busy]="store.rowsLoading()" (pageChange)="goTo($event)" (limitChange)="setLimit($event)" />
            }
          </div>
        </header>
        @if (exportError(); as err) {<p class="export-err" role="alert">{{ err }}</p>}

        @if (store.rowsError(); as err) {
          <app-load-error class="err" title="Tickets could not be loaded" [message]="err" (retry)="store.retry()" />
        } @else {
          @if (page(); as p) {
            @if (p.rows.length) {
              <app-explore-ticket-table [rows]="p.rows" [sort]="store.view().sort" [busy]="store.rowsLoading()"
                [showTeam]="showTeam()" [showPriority]="showPriority()" [showResolution]="showResolution()"
                [hidden]="hiddenColumns()" [query]="store.view().q" [openId]="selected()?.id ?? null"
                (sortChange)="setSort($event)" (open)="selected.set($event)" />
              <footer class="foot">
                <app-explore-pager label="Pages, bottom" [page]="store.view().page" [limit]="store.view().limit" [total]="p.total"
                  [busy]="store.rowsLoading()" (pageChange)="goTo($event, true)" (limitChange)="setLimit($event)" />
              </footer>
            } @else if (p.total > 0) {
              <tk-empty-state title="This page is past the end" [text]="'There are ' + fmt(p.total) + ' tickets on fewer pages.'">
                <button type="button" class="btn" (click)="goTo(1)">Go to the first page</button>
              </tk-empty-state>
            } @else if (emptyKind() === 'filters') {
              @if (searchOnly()) {
                <tk-empty-state [title]="'No tickets match “' + store.view().q + '”'" [text]="'Nothing in ' + store.rangeLabel() + ' matches this search.'">
                  <button type="button" class="btn" (click)="clearSearch()">Clear search</button>
                </tk-empty-state>
              } @else {
                <tk-empty-state title="No tickets match" [text]="'Nothing in ' + store.rangeLabel() + ' matches these filters.'">
                  <button type="button" class="btn" (click)="store.clearFilters()">Clear filters</button>
                </tk-empty-state>
              }
            } @else {
              <tk-empty-state [title]="emptyTitle()" [text]="emptyText()">
                @if (noData()) {
                  <a class="btn btn-primary" routerLink="/tickets/settings" [queryParams]="{ section: 'sources' }">Data sources</a>
                } @else {
                  <button type="button" class="btn btn-primary" (click)="store.applyPreset('latest-week')">Jump to the latest week with data</button>
                }
              </tk-empty-state>
            }
          } @else {
            <div class="sk-wrap" aria-busy="true" aria-label="Loading tickets">
              <div class="sk-head"><span class="sk skeleton"></span><span class="sk skeleton"></span><span class="sk skeleton"></span></div>
              @for (n of skeletonRows; track n) {
                <div class="sk-row"><span class="sk skeleton"></span><span class="sk skeleton"></span><span class="sk skeleton wide"></span><span class="sk skeleton"></span></div>
              }
            </div>
          }
        }
      </section>

      <app-explore-ticket-drawer [row]="selected()" [position]="position()" (step)="step($event)" (closed)="selected.set(null)" />
    </div>
  `,
  styles: `
    .explore { display: flex; flex-direction: column; gap: var(--ta-gap); padding-bottom: var(--s6); }
    .note { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px var(--s2); margin: calc(-1 * var(--s2)) 0 0; color: var(--ink-3); font-size: var(--t-small); }
    .link { padding: 0; border: 0; background: none; color: var(--duty-hover); font: inherit; font-weight: 600; cursor: pointer; }
    .link:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; border-radius: 4px; }
    /* clip, not hidden: the table header stays sticky against the page scroller */
    .results {
      container: results / inline-size; background: var(--panel); border: 1px solid var(--line); border-radius: var(--r3);
      box-shadow: var(--neu-raised); overflow: clip; --ta-sticky-top: var(--ex-top, 0px);
    }
    .head {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s2) var(--s4);
      padding: var(--s3) var(--s4); border-bottom: 1px solid var(--line); min-height: 64px;
    }
    h2 { display: grid; gap: 2px; min-width: 0; font-size: var(--t-h2); font-weight: 600; color: var(--ink-2); }
    .title { display: flex; align-items: baseline; gap: var(--s1); }
    .count { font-family: var(--font-figure); font-size: 22px; font-weight: var(--w-figure); color: var(--ink); font-variant-numeric: tabular-nums; }
    .ctx { color: var(--ink-3); font-size: var(--t-small); font-weight: 500; }
    .tools { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2) var(--s3); }
    .export { font-size: var(--t-small); }
    .sort-pick {
      position: relative; display: none; align-items: center; height: var(--ctl-h, 36px);
      border: 1px solid var(--line); border-radius: 999px; background: var(--well); color: var(--ink-2);
      box-shadow: var(--neu-inset); transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    .sort-pick ng-icon { position: absolute; left: 12px; pointer-events: none; }
    .sort-pick select {
      height: 100%; padding: 0 14px 0 34px; border: 0; border-radius: 999px; background: transparent; color: var(--ink);
      font: inherit; font-size: var(--t-small); appearance: none; cursor: pointer;
    }
    .sort-pick:focus-within { border-color: var(--ring); box-shadow: var(--neu-inset), var(--neu-glow); }
    .sort-pick select:focus { outline: none; }
    .export-err { margin: 0; padding: var(--s2) var(--s4); color: var(--danger); font-size: var(--t-small); }
    .foot { display: flex; justify-content: flex-end; padding: var(--s3) var(--s4); border-top: 1px solid var(--line); }
    tk-empty-state, .err { margin: var(--s4); }
    .sk-wrap { padding-bottom: var(--s2); }
    .sk-head, .sk-row { display: grid; grid-template-columns: 116px 116px minmax(0, 1fr) 18%; gap: 24px; align-items: center; padding: 0 var(--s4); }
    .sk-head { height: 37px; background: var(--well); border-bottom: 1px solid var(--line); }
    .sk-head .sk { height: 8px; width: 56px; }
    .sk-row { height: 66px; border-bottom: 1px solid var(--line-soft); }
    .sk { height: 11px; border-radius: 4px; } /* shimmer comes from the global .skeleton */
    .sk.wide { width: 80%; }
    .sk-row .sk:last-child { width: 60%; }
    @media (prefers-reduced-motion: no-preference) {
      .spin { animation: spin 900ms linear infinite; }
    }
    @keyframes spin { to { transform: rotate(360deg); } }

    /* card list (phones, narrow tablets): sort moves to a select, the top pager goes, Export is an icon */
    @container results (max-width: 859px) {
      .head { padding: var(--s3) 16px; }
      .sort-pick { display: inline-flex; }
      app-explore-pager.top { display: none; }
      .tools { flex: 1 1 100%; flex-wrap: nowrap; }
      .export { margin-left: auto; width: var(--ctl-h, 36px); padding: 0; }
      .export-label { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
      .foot { padding: var(--s3); }
      .foot app-explore-pager { flex: 1; }
      .sk-head { display: none; }
      .sk-row { grid-template-columns: 1fr 1fr; height: 104px; row-gap: 10px; }
      .sk-row .sk.wide { grid-column: 1 / -1; }
    }
    @media (pointer: coarse) {
      .sort-pick, .export { height: 44px; }
      .export { width: 44px; }
      .sort-pick select { font-size: 16px; }
    }
  `,
})
export class ExploreComponent {
  protected readonly store = inject(TicketsStore);
  /** Nothing uploaded at all: there is no week to go to. */
  protected readonly noData = computed(() => !!this.store.sources()?.datasets.every((d) => !d.rows));
  private readonly api = inject(TicketsApi);
  private readonly destroyRef = inject(DestroyRef);
  private readonly chips = viewChild.required(FilterChipsComponent);
  private readonly table = viewChild(TicketTableComponent);
  private readonly results = viewChild.required<ElementRef<HTMLElement>>('results');

  protected readonly fmt = fmtInt;
  protected readonly skeletonRows = SKELETON_ROWS;
  protected readonly selected = signal<TicketRow | null>(null);
  protected readonly exporting = signal(false);
  protected readonly exportError = signal<string | null>(null);
  protected readonly showRanks = signal(false);
  /** Height of the sticky Ticket Analyser chrome, so the table header sticks just under it. */
  protected readonly stickyTop = signal(0);

  protected readonly page = computed(() => this.store.rows());
  protected readonly total = computed(() => this.page()?.total ?? null);
  /** Whole-period emptiness wins over filters, so a stale export is never blamed on a chip. */
  protected readonly emptyKind = computed(() => {
    const v = this.store.view();
    return emptyReason({
      from: v.from,
      dataThrough: this.store.dataThrough(),
      periodCount: this.store.scopeCounts()[v.scope === '' ? 'all' : v.scope],
      narrowed: v.q !== '' || Object.keys(v.filters).length > 0,
    });
  });
  protected readonly searchOnly = computed(() => {
    const v = this.store.view();
    return v.q !== '' && Object.keys(v.filters).length === 0;
  });
  /** One team throughout is not worth a column (same rule as the Brief's Teams ranking). */
  protected readonly showTeam = computed(
    () => (this.store.facets()?.teams.length ?? 0) > 1 || new Set(this.page()?.rows.map((r) => r.team)).size > 1,
  );
  protected readonly showPriority = computed(
    () => (this.store.facets()?.priorities.length ?? 0) > 0 || !!this.page()?.rows.some((r) => r.priority),
  );
  protected readonly showResolution = computed(
    () => !!this.store.explore()?.resolution || !!this.page()?.rows.some((r) => r.resolution_hours !== null),
  );
  protected readonly hiddenColumns = computed<ColumnId[]>(() => {
    const filters = this.store.view().filters as Record<string, string | undefined>;
    return FILTER_COLUMNS.filter((c) => !!filters[c]);
  });
  protected readonly sortOptions = computed(() =>
    SORT_OPTIONS.filter((o) => o.value !== '-resolution' || this.showResolution()),
  );
  /** Where the open ticket sits in the current page, for the drawer's previous/next. */
  protected readonly position = computed(() => {
    const id = this.selected()?.id;
    const rows = this.page()?.rows ?? [];
    const index = rows.findIndex((r) => r.id === id);
    return index < 0 ? null : { index, count: rows.length };
  });

  protected readonly emptyTitle = computed(() => `No tickets in ${this.store.rangeLabel()}`);
  protected readonly emptyText = computed(() => {
    const through = this.store.dataThrough();
    const noun = DATASET_NOUN[this.store.view().scope];
    if (!through) return `No ${noun}data has been uploaded yet. Add an export in Settings, Data sources.`;
    const ends = `The latest ${noun}data ends ${formatDay(through)}.`;
    return through < this.store.view().from ? ends : `No ${noun}tickets were recorded in these dates. ${ends}`;
  });

  constructor() {
    afterNextRender(() => this.watchChrome());
  }

  /** Page changes from the bottom pager bring the top of the list back into view. */
  protected goTo(page: number, fromBottom = false): void {
    this.store.patch({ page });
    if (fromBottom) this.revealResults();
  }

  protected setLimit(limit: number): void {
    this.store.patch({ limit });
  }

  protected setSort(sort: RowSort): void {
    if (sort !== this.store.view().sort) this.store.patch({ sort });
  }

  protected clearSearch(): void {
    this.store.patch({ q: '', page: 1 });
  }

  /** Previous/next in the drawer walks the current page. */
  protected step(dir: -1 | 1): void {
    const pos = this.position();
    const rows = this.page()?.rows ?? [];
    const next = pos ? rows[pos.index + dir] : undefined;
    if (!next || !pos) return;
    this.selected.set(next);
    this.table()?.focusRow(pos.index + dir, false);
  }

  /** Export every ticket in the view (all filters, search and sort; no paging). */
  protected exportView(): void {
    const v = this.store.view();
    const query: RowQuery = {
      scope: v.scope,
      date_from: v.from,
      date_to: v.to,
      noise: v.noise, // the file holds what the table shows: hidden alerts stay out of it too
      ...v.filters,
      q: v.q,
      sort: v.sort,
      page: 1,
      limit: v.limit,
    };
    this.exporting.set(true);
    this.exportError.set(null);
    this.api
      .download(query)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (file) => {
          this.exporting.set(false);
          this.api.saveBlob(file.blob, file.filename);
        },
        error: (e: unknown) => {
          this.exporting.set(false);
          this.exportError.set(apiErrorMessage(e, 'The export failed. Try again.'));
        },
      });
  }

  /** ArrowDown in the search box moves into the list. */
  protected enterTable(event: Event): void {
    if (event.target instanceof HTMLInputElement && event.target.type === 'search') {
      event.preventDefault();
      this.table()?.focusRow(0);
    }
  }

  /** "/" focuses the search; J and K step through tickets while the drawer is open. */
  protected onDocumentKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey || isEditable(event.target)) return;
    if (this.selected() && (event.key === 'j' || event.key === 'k')) {
      event.preventDefault();
      this.step(event.key === 'j' ? 1 : -1);
      return;
    }
    if (event.key !== '/' || this.selected()) return;
    event.preventDefault();
    this.chips().focusSearch();
  }

  private revealResults(): void {
    const el = this.results().nativeElement;
    if (el.getBoundingClientRect().top >= this.stickyTop()) return;
    el.scrollIntoView({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  /** Follow the sticky chrome's height (it changes with the filter bar and the window width). */
  private watchChrome(): void {
    const chrome = document.querySelector<HTMLElement>('app-tickets-shell .chrome');
    if (!chrome || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const css = getComputedStyle(chrome);
      this.stickyTop.set(css.position === 'sticky' ? Math.max(0, chrome.offsetHeight + (parseFloat(css.top) || 0)) : 0);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(chrome);
    measure();
    this.destroyRef.onDestroy(() => observer.disconnect());
  }
}
