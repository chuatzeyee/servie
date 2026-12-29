import { DOCUMENT } from '@angular/common';
import { Injectable, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filter, fromEvent } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { OrgProfileService } from '../../core/org-profile.service';
import { Dashboard, Huddle } from '../../core/models';
import { TicketsApi } from '../tickets/data/tickets-api';
import { InsightQuery, Scope } from '../tickets/models';
import { createLoader } from '../tickets/state/loader';
import { DateRange, dayIn, parseIso } from '../tickets/state/period';
import { TICKETS_CLOCK } from '../tickets/state/tickets-store';
import { HeroState, NO_COUNTS, ScopeCounts, hasNoData, homeWeek, staleNotice } from './pulse-model';

/** The heading both Home modes show when last week fails to load; with a full stop it is also the loader's fallback. */
export const WEEK_LOAD_ERROR = "Last week's tickets could not be loaded";

/**
 * Data for the tickets-first Home: last week's insight (the exact request the Brief opens with, so the
 * backend's warm cache answers it), the scope switch, and the team items. Provided by DashboardComponent.
 * Each section only loads (and the components only render it) when the user can view its module.
 */
@Injectable()
export class HomePulseStore {
  private readonly tickets = inject(TicketsApi);
  private readonly api = inject(ApiService);
  private readonly clock = inject(TICKETS_CLOCK);
  private readonly auth = inject(AuthService);
  private readonly org = inject(OrgProfileService);

  /** Which of Home's sections the signed-in user may see: tickets (the week), tasks and inventory (Team),
   * huddles (the next huddle line). */
  readonly showTickets = computed(() => this.auth.can('tickets'));
  readonly showTasks = computed(() => this.auth.can('tasks'));
  readonly showInventory = computed(() => this.auth.can('inventory'));
  readonly showHuddles = computed(() => this.auth.can('huddles'));
  /** The Team block has something to say: tasks, holdings or the next huddle. */
  readonly showTeam = computed(() => this.showTasks() || this.showInventory() || this.showHuddles());

  private readonly now = signal(this.clock());
  /** Today in the organisation's time zone, as an ISO day (the Ticket Analyser's); `now` is refreshed when the tab is shown again so an open tab rolls to the new week. */
  private readonly todayIso = computed(() => dayIn(this.org.profile().timezone, this.now()));
  readonly today = computed(() => parseIso(this.todayIso()));
  readonly scope = signal<Scope>('');

  private readonly sourcesLoader = createLoader(
    computed(() => (this.showTickets() ? 'sources' : null)),
    () => this.tickets.sources(),
    'Could not load data sources.',
  );
  readonly sources = this.sourcesLoader.data;
  readonly sourcesError = this.sourcesLoader.error;
  private readonly settled = computed(() => this.sources() !== null || this.sourcesError() !== null);

  /** The week shown: null until the sources say how far the data reaches. */
  readonly week = computed<DateRange | null>(() => (this.settled() ? homeWeek(this.today(), this.sources()) : null));

  private readonly query = computed<InsightQuery | null>(() => {
    const w = this.week();
    if (!w || hasNoData(this.sources())) return null;
    return { scope: this.scope(), date_from: w.from, date_to: w.to, compare: 'prev', noise: 'hide' };
  });
  private readonly insightLoader = createLoader(this.query, (q) => this.tickets.insight(q), `${WEEK_LOAD_ERROR}.`);
  readonly insight = this.insightLoader.data;
  readonly error = this.insightLoader.error;
  /**
   * The reason to show under the WEEK_LOAD_ERROR heading, or '' when the API gave none (an unhandled 500,
   * a gateway's 502 or 504 page): the loader then falls back to the heading itself, which would say it twice.
   */
  readonly errorDetail = computed(() => {
    const e = (this.error() || this.sourcesError() || '').trim();
    return e.replace(/\.$/, '') === WEEK_LOAD_ERROR ? '' : e;
  });
  /** A newer request (scope switch) is in flight over data already shown. */
  readonly refreshing = computed(() => this.insightLoader.loading() && this.insight() !== null);

  readonly state = computed<HeroState>(() => {
    if (hasNoData(this.sources())) return 'nodata';
    const data = this.insight();
    if (!data) return this.error() ? 'error' : 'loading';
    return data.totals.total === 0 ? 'empty' : 'ready';
  });

  /** All-scope counts survive a scope switch, so the segmented control keeps them while another scope loads. */
  private readonly allCounts = signal<{ key: string; counts: ScopeCounts } | null>(null);
  readonly counts = computed<ScopeCounts>(() => {
    const data = this.insight();
    const q = this.insightLoader.loadedQuery();
    const w = this.week();
    const key = w ? `${w.from}|${w.to}` : '';
    const cached = this.allCounts()?.key === key ? this.allCounts()!.counts : NO_COUNTS;
    if (!data || !q || `${q.date_from}|${q.date_to}` !== key) return cached;
    if (q.scope !== '') return { ...cached, [q.scope]: data.totals.total };
    const { total, by_dataset } = data.totals;
    return { all: total, interaction: by_dataset.interaction, incident: by_dataset.incident };
  });

  readonly notice = computed(() => {
    const w = this.week();
    if (!w || this.state() === 'nodata') return '';
    return staleNotice(this.state() === 'ready' ? this.insight() : null, this.scope(), w, this.today());
  });

  // ---- team ----
  private readonly teamLoader = createLoader(
    computed(() => (this.showTasks() || this.showInventory() ? 'team' : null)),
    () => this.api.get<Dashboard>('/dashboard'),
    'Team items could not be loaded.',
  );
  readonly team = this.teamLoader.data;
  readonly teamError = this.teamLoader.error;
  private readonly huddlesLoader = createLoader(
    computed(() => (this.showHuddles() ? 'huddles' : null)),
    () => this.api.get<Huddle[]>('/huddles'),
    '',
  );
  /** The next huddle that is live or still to come. */
  readonly nextHuddle = computed<Huddle | null>(() => {
    const now = new Date().toISOString();
    const open = (this.huddlesLoader.data() ?? []).filter((h) => h.status === 'live' || (h.status === 'draft' && (h.scheduled_for ?? '') >= now.slice(0, 10)));
    const live = open.find((h) => h.status === 'live');
    return live ?? [...open].sort((a, b) => (a.scheduled_for ?? '').localeCompare(b.scheduled_for ?? ''))[0] ?? null;
  });

  constructor() {
    const doc = inject(DOCUMENT);
    fromEvent(doc, 'visibilitychange')
      .pipe(
        filter(() => doc.visibilityState === 'visible'),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.now.set(this.clock()));
  }

  setScope(scope: Scope): void {
    this.rememberAllCounts();
    this.scope.set(scope);
  }

  retry(): void {
    if (this.sourcesError()) this.sourcesLoader.retry();
    this.insightLoader.retry();
  }

  reloadTeam(): void {
    this.teamLoader.retry();
  }

  private rememberAllCounts(): void {
    const q = this.insightLoader.loadedQuery();
    const data = this.insight();
    if (!q || !data || q.scope !== '') return;
    const { total, by_dataset } = data.totals;
    this.allCounts.set({
      key: `${q.date_from}|${q.date_to}`,
      counts: { all: total, interaction: by_dataset.interaction, incident: by_dataset.incident },
    });
  }
}
