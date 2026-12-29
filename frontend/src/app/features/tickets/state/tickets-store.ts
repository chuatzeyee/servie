import { DOCUMENT } from '@angular/common';
import { Injectable, InjectionToken, Provider, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { NavigationEnd, Params, Router, UrlTree } from '@angular/router';
import { Subject, debounceTime, filter, fromEvent, skip } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { OrgProfileService } from '../../../core/org-profile.service';
import { TicketsApi } from '../data/tickets-api';
import { Dataset, InsightQuery, PeriodQuery, RowQuery, Scope, Sources, TicketFilters } from '../models';
import { DeckNarrative } from '../present/deck-narrative';
import { createLoader } from './loader';
import { accountedThrough } from './coverage';
import { DateRange, PresetKey, dayIn, parseIso, presetFor, rangeLabel, resolvePreset, stepRange } from './period';
import {
  VIEW_PARAM_KEYS,
  ViewState,
  cleanFilters,
  fromQueryParams,
  hasFilters,
  scopeFromParam,
  sharedView,
  toQueryParams,
} from './view-state';

export type { ViewState } from './view-state';
export { DEFAULT_LIMIT, DEFAULT_SORT, fromQueryParams, sharedView, toQueryParams } from './view-state';

export type TicketsView = 'brief' | 'explore' | 'trends' | 'reports' | 'settings' | 'present';
/** Which views a store instance serves: the tabbed shell or the full-screen deck. */
export type StoreHost = 'shell' | 'deck';

export const TICKETS_STORE_HOST = new InjectionToken<StoreHost>('TICKETS_STORE_HOST', {
  factory: () => 'shell',
});

/** Route providers for a store. Route injectors outlive navigation, so each store stays idle outside its host. */
export function provideTicketsStore(host: StoreHost): Provider[] {
  return [TicketsStore, { provide: TICKETS_STORE_HOST, useValue: host }];
}
/** The wall clock, injectable so tests can move "today" across a week boundary. */
export const TICKETS_CLOCK = new InjectionToken<() => Date>('TICKETS_CLOCK', {
  factory: () => () => new Date(),
});
export type ScopeCounts = Record<'all' | Dataset, number | null>;

const VIEWS: readonly TicketsView[] = ['brief', 'explore', 'trends', 'reports', 'settings', 'present'];
const SEARCH_DEBOUNCE_MS = 300;
const NO_COUNTS: ScopeCounts = { all: null, interaction: null, incident: null };
const CLEARED_PARAMS: Params = Object.fromEntries(VIEW_PARAM_KEYS.map((k) => [k, null]));

/** The Ticket Analyser view under the URL if `host` serves it, else null (the store idles). */
function viewOf(url: UrlTree, host: StoreHost): TicketsView | null {
  const [root, segment] = (url.root.children['primary']?.segments ?? []).map((s) => s.path);
  if (root !== 'tickets') return null;
  const view = segment === undefined ? 'brief' : VIEWS.find((v) => v === segment);
  if (!view) return null;
  return (view === 'present') === (host === 'deck') ? view : null;
}

/** Trends opens on the last 12 months compared year on year unless the URL says otherwise. */
function withTrendsDefaults(p: Params): Params {
  const hasPeriod = ['from', 'to', 'preset'].some((k) => p[k]);
  return {
    ...p,
    ...(hasPeriod ? {} : { preset: 'last-12m' }),
    ...(p['compare'] ? {} : { compare: 'yoy' }),
  };
}

/** Last day the scope's data accounts for (the weekend after Friday's walk-ups counts); for All, the freshest dataset. */
export function dataThroughFor(sources: Sources | null, scope: Scope): string | null {
  const lasts = (sources?.datasets ?? [])
    .filter((d) => scope === '' || d.dataset === scope)
    .map((d) => accountedThrough(d.dataset, d.last?.slice(0, 10) ?? null) ?? '')
    .filter((d) => d !== '')
    .sort();
  return lasts.at(-1) ?? null;
}

const periodKey = (q: { date_from: string; date_to: string }): string => `${q.date_from}|${q.date_to}`;

function countsOf(totals: { total: number; by_dataset: Record<Dataset, number> }): ScopeCounts {
  return { all: totals.total, interaction: totals.by_dataset.interaction, incident: totals.by_dataset.incident };
}

/**
 * URL-synced view state and data loaders for the Ticket Analyser.
 * Provided per route via provideTicketsStore() (TICKETS_ROUTES and the deck route), not in root.
 */
@Injectable()
export class TicketsStore {
  private readonly router = inject(Router);
  private readonly api = inject(TicketsApi);
  private readonly narrative = inject(DeckNarrative);
  private readonly search$ = new Subject<string>();

  private readonly clock = inject(TICKETS_CLOCK);
  private readonly org = inject(OrgProfileService).profile;
  /** The month the financial year starts, 1 to 12. */
  readonly fyMonth = computed(() => this.org().fy_start_month);
  private readonly now = signal(this.clock());
  /**
   * Today's date in the organisation's time zone, as an ISO day. The route injector lives as long as the app, so `now` is refreshed on every
   * navigation and whenever the tab becomes visible again; string equality keeps same-day refreshes inert.
   */
  private readonly todayIso = computed(() => dayIn(this.org().timezone, this.now()));
  /** Midnight of today, as this browser's local time; moves forward in a long-lived session. */
  readonly today = computed(() => parseIso(this.todayIso()));
  private readonly auth = inject(AuthService);
  readonly isManager = computed(() => this.auth.can('tickets', 'manage'));

  private readonly host = inject(TICKETS_STORE_HOST);
  private readonly url = signal<UrlTree>(this.currentUrl());
  readonly activeView = computed(() => viewOf(this.url(), this.host));
  private readonly params = computed(() => {
    const p = this.url().queryParams;
    return this.activeView() === 'trends' ? withTrendsDefaults(p) : p;
  });

  // ---- sources (drive the default period) ----
  private readonly sourcesLoader = createLoader(
    computed(() => (this.activeView() ? 'sources' : null)),
    () => this.api.sources(),
    'Could not load data sources.',
  );
  readonly sources = this.sourcesLoader.data;
  readonly sourcesError = this.sourcesLoader.error;
  private readonly sourcesSettled = computed(() => this.sources() !== null || this.sourcesError() !== null);

  // ---- view state ----
  readonly dataThrough = computed(() => dataThroughFor(this.sources(), scopeFromParam(this.params()['scope'])));
  readonly view = computed<ViewState>(() => fromQueryParams(this.params(), this.today(), this.dataThrough(), this.fyMonth()));
  readonly range = computed<DateRange>(() => ({ from: this.view().from, to: this.view().to }));
  readonly rangeLabel = computed(() => rangeLabel(this.range()));
  readonly preset = computed(() => presetFor(this.range(), this.today(), this.dataThrough(), this.fyMonth()));
  /** Query params shared by every tab (scope, period, compare, noise). */
  readonly sharedParams = computed(() => toQueryParams(sharedView(this.view())));

  // ---- overview: scope / period / compare / noise only ----
  private readonly overviewQuery = computed<InsightQuery | null>(() => {
    const active = this.activeView();
    if (!active || active === 'settings' || !this.sourcesSettled()) return null;
    const v = this.view();
    // Reports always cover both datasets
    const scope = active === 'reports' ? '' : v.scope;
    return { scope, date_from: v.from, date_to: v.to, compare: v.compare, noise: v.noise };
  });
  private readonly overviewLoader = createLoader(
    this.overviewQuery,
    (q) => this.api.insight(q),
    'Could not load the ticket analysis.',
  );
  readonly overview = this.overviewLoader.data;
  readonly overviewLoading = this.overviewLoader.loading;
  readonly overviewError = this.overviewLoader.error;
  /**
   * The scope the shown overview answers (not the URL scope), so layout that depends on scope changes in
   * the same frame as the numbers. Falls back to the URL scope before the first load.
   */
  readonly overviewScope = computed<Scope>(() => this.overviewLoader.loadedQuery()?.scope ?? this.view().scope);
  /** A newer overview is loading while older figures stay on screen (refresh, not first load). */
  readonly refreshing = computed(() => this.overviewLoading() && this.overview() !== null);

  // ---- explore: the same insight narrowed by the explore filters ----
  private readonly onExplore = computed(() => this.activeView() === 'explore' && this.sourcesSettled());
  private readonly exploreLoader = createLoader(
    computed<InsightQuery | null>(() => {
      const base = this.overviewQuery();
      const filters = cleanFilters(this.view().filters);
      return this.onExplore() && base && hasFilters(filters) ? { ...base, ...filters } : null;
    }),
    (q) => this.api.insight(q),
    'Could not load the filtered analysis.',
  );
  private readonly filtered = computed(() => hasFilters(this.view().filters));
  /**
   * Keeps the previous figures on screen while a narrower query loads (the first filter shows the
   * unfiltered overview dimmed), so panels reshape in place instead of collapsing to skeletons.
   */
  readonly explore = computed(() =>
    this.filtered() ? (this.exploreLoader.data() ?? (this.exploreLoader.error() ? null : this.overview())) : this.overview(),
  );
  readonly exploreLoading = computed(() =>
    this.filtered() ? this.exploreLoader.loading() : this.overviewLoading(),
  );
  readonly exploreError = computed(() => (this.filtered() ? this.exploreLoader.error() : this.overviewError()));

  private readonly periodQuery = computed<PeriodQuery | null>(() => {
    const v = this.view();
    return this.onExplore() ? { scope: v.scope, date_from: v.from, date_to: v.to, noise: v.noise } : null;
  });
  private readonly facetsLoader = createLoader(this.periodQuery, (q) => this.api.facets(q), 'Could not load filters.');
  readonly facets = this.facetsLoader.data;
  readonly facetsLoading = this.facetsLoader.loading;
  readonly facetsError = this.facetsLoader.error;

  private readonly rowsLoader = createLoader(
    computed<RowQuery | null>(() => {
      const base = this.periodQuery();
      const v = this.view();
      return base && { ...base, ...cleanFilters(v.filters), q: v.q, sort: v.sort, page: v.page, limit: v.limit };
    }),
    (q) => this.api.rows(q),
    'Could not load tickets.',
  );
  readonly rows = this.rowsLoader.data;
  readonly rowsLoading = this.rowsLoader.loading;
  readonly rowsError = this.rowsLoader.error;

  // ---- filter-bar figures ----
  /**
   * All-scope split for the period when the page itself shows one dataset (deep link or a period step on
   * Walk-ups / Incidents), so the scope control always shows all three counts and never changes width.
   */
  private readonly allCountsLoader = createLoader(
    computed<InsightQuery | null>(() => {
      const q = this.overviewQuery();
      if (!q || q.scope === '') return null;
      const key = periodKey(q);
      return this.allCounts()?.key === key ? null : { ...q, scope: '' };
    }),
    (q) => this.api.insight(q),
    'Could not load scope counts.',
  );

  /** Period counts per scope: from the All-scope overview, the side load above, or the remembered split. */
  readonly scopeCounts = computed<ScopeCounts>(() => {
    const v = this.view();
    const key = periodKey({ date_from: v.from, date_to: v.to });
    const data = this.overview();
    const q = this.overviewLoader.loadedQuery();
    if (data && q && q.scope === '' && periodKey(q) === key) return countsOf(data.totals);
    const side = this.allCountsLoader.data();
    const sideQ = this.allCountsLoader.loadedQuery();
    if (side && sideQ && periodKey(sideQ) === key) return countsOf(side.totals);
    const cached = this.cachedAllCounts(v);
    if (cached !== NO_COUNTS || !data || !q || periodKey(q) !== key || q.scope === '') return cached;
    return { ...NO_COUNTS, [q.scope]: data.totals.total };
  });
  private readonly allCounts = signal<{ key: string; counts: ScopeCounts } | null>(null);

  /**
   * Alerts and facilities the noise switch leaves out: totals.hidden while hidden, else the
   * alerts and facilities the totals currently include (what hiding would take out).
   */
  readonly noiseCount = computed(() => {
    const totals = this.overview()?.totals;
    if (!totals) return null;
    const hidden = totals.hidden ?? 0;
    return hidden > 0 ? hidden : totals.by_class.context;
  });

  constructor() {
    this.router.events
      .pipe(
        filter((e): e is NavigationEnd => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe((e) => {
        this.refreshToday();
        this.url.set(this.router.parseUrl(e.urlAfterRedirects));
      });
    // changed in Admin: the figures of the same period may compare with other dates now
    toObservable(computed(() => `${this.org().timezone} ${this.fyMonth()}`))
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => {
        this.invalidate();
        this.narrative.clear();
      });
    const doc = inject(DOCUMENT);
    fromEvent(doc, 'visibilitychange')
      .pipe(
        filter(() => doc.visibilityState === 'visible'),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.refreshToday());
    this.search$
      .pipe(debounceTime(SEARCH_DEBOUNCE_MS), takeUntilDestroyed())
      .subscribe((q) => this.navigate({ q }, true));
  }

  // ---- intents ----
  /** Update the view through the URL. A search-only patch is debounced; any other change resets to page 1. */
  patch(p: Partial<ViewState>): void {
    const keys = Object.keys(p);
    if (keys.length === 1 && p.q !== undefined) {
      this.search$.next(p.q);
      return;
    }
    this.navigate(p);
  }

  setRange(r: DateRange): void {
    this.patch({ from: r.from, to: r.to });
  }

  applyPreset(k: PresetKey): void {
    this.refreshToday();
    this.setRange(resolvePreset(k, this.today(), this.dataThrough(), this.fyMonth()));
  }

  step(dir: -1 | 1): void {
    this.setRange(stepRange(this.range(), dir));
  }

  setFilter<K extends keyof TicketFilters>(k: K, v: TicketFilters[K]): void {
    this.patch({ filters: cleanFilters({ ...this.view().filters, [k]: v }) });
  }

  clearFilters(): void {
    this.patch({ filters: {}, q: '' });
  }

  /** Open Explore with the current scope and period narrowed by `f`. */
  exploreWith(f: TicketFilters): void {
    const next = { ...sharedView(this.view()), filters: cleanFilters(f) };
    this.router.navigate(['/tickets/explore'], { queryParams: toQueryParams(next) });
  }

  /** The deck URL for the current view; the deck returns to the current page on exit. */
  presentUrl(): string {
    const v = this.view();
    const queryParams = { ...toQueryParams({ ...sharedView(v), filters: v.filters }), returnUrl: this.router.url };
    return this.router.serializeUrl(this.router.createUrlTree(['/tickets/present'], { queryParams }));
  }

  reloadSources(): void {
    this.sourcesLoader.retry();
  }

  /**
   * Stored data changed server-side (reclassify, AI classify, upload, batch delete, gap ack):
   * re-run every load, even for an unchanged query. Loaders paused on a null query re-run when it returns.
   */
  invalidate(): void {
    this.loaders().forEach((l) => l.retry());
  }

  /** Re-run every load that failed. */
  retry(): void {
    this.loaders()
      .filter((l) => l.error() !== null)
      .forEach((l) => l.retry());
  }

  // ---- internals ----
  private loaders(): ReadonlyArray<{ error(): string | null; retry(): void }> {
    return [this.sourcesLoader, this.overviewLoader, this.exploreLoader, this.facetsLoader, this.rowsLoader, this.allCountsLoader];
  }

  private refreshToday(): void {
    this.now.set(this.clock());
  }

  private navigate(p: Partial<ViewState>, replaceUrl = false): void {
    const resetPage = p.page === undefined && Object.keys(p).length > 0;
    const next: ViewState = { ...this.view(), ...(resetPage ? { page: 1 } : {}), ...p };
    this.rememberAllCounts();
    this.router.navigate([], {
      queryParams: { ...CLEARED_PARAMS, ...toQueryParams(next) },
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }

  /** Keep the All-scope split so the scope control can still show it after switching scope. */
  private rememberAllCounts(): void {
    const v = this.view();
    const counts = this.scopeCounts();
    if (counts.all === null || counts.interaction === null || counts.incident === null) return;
    this.allCounts.set({ key: periodKey({ date_from: v.from, date_to: v.to }), counts });
  }

  private cachedAllCounts(v: ViewState): ScopeCounts {
    const cached = this.allCounts();
    return cached?.key === periodKey({ date_from: v.from, date_to: v.to }) ? cached.counts : NO_COUNTS;
  }

  /** During the first navigation the router has not committed the URL yet. */
  private currentUrl(): UrlTree {
    return this.router.getCurrentNavigation()?.finalUrl ?? this.router.parseUrl(this.router.url);
  }
}
