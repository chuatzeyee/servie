import { Injectable, Signal, computed, inject } from '@angular/core';
import { TicketsApi } from '../../tickets/data/tickets-api';
import { Dataset, Facets, InsightQuery, PeriodQuery } from '../../tickets/models';
import { Loader, createLoader } from '../../tickets/state/loader';
import { HomePulseStore } from '../home-pulse.store';
import { Backlog, BacklogFacets, BacklogQueries, backlogOf, backlogQueries } from './glance-model';
import { browserKey } from '../../../core/edition';

const SEEN_KEY = browserKey('home_glance_seen');

function firstGlanceThisSession(): boolean {
  try {
    if (sessionStorage.getItem(SEEN_KEY)) return false;
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // storage unavailable (private mode): always animate
  }
  return true;
}

/**
 * What Glance reads beyond the shared store: each channel's own insight (8-week trend and normal range) and the
 * open backlog from /facets. They wait for the store's insight, so the headline request never queues behind them,
 * and they use the store's request shape so the server's warm cache answers the channel insights.
 * Provided by GlanceHomeComponent, so Editorial mode never makes these requests.
 */
@Injectable()
export class GlanceData {
  private readonly store = inject(HomePulseStore);
  private readonly api = inject(TicketsApi);

  /**
   * The first Glance this session gets the full entrance (rise, count-up, drawn trends); later visits and a
   * switch over data already loaded only fade, so a mode switch stays a quiet crossfade.
   */
  readonly entrance = firstGlanceThisSession() && this.store.insight() === null;

  /** The week's tickets are in (or were, before a refetch), so the extra requests may start. */
  private readonly started = computed(() => this.store.insight() !== null);

  readonly walkups = this.channel('interaction');
  readonly incidents = this.channel('incident');

  private readonly queries = computed<BacklogQueries | null>(() => (this.started() ? backlogQueries(this.store.today()) : null));
  private readonly parts = {
    interaction: this.facets((q) => q.interaction),
    incident: this.facets((q) => q.incident),
    overWeek: this.facets((q) => q.overWeek),
    overMonth: this.facets((q) => q.overMonth),
  } satisfies Record<keyof BacklogFacets, Loader<PeriodQuery, Facets>>;
  private readonly loaders = Object.values(this.parts);

  /** Tickets still open at the last upload; null until all four counts are in. */
  readonly backlog = computed<Backlog | null>(() => {
    const p = this.parts;
    const [interaction, incident, overWeek, overMonth] = [p.interaction, p.incident, p.overWeek, p.overMonth].map((l) => l.data());
    return interaction && incident && overWeek && overMonth ? backlogOf({ interaction, incident, overWeek, overMonth }) : null;
  });
  readonly backlogError = computed(() => this.loaders.map((l) => l.error()).find((e) => !!e) ?? null);

  retryBacklog(): void {
    this.loaders.filter((l) => l.error()).forEach((l) => l.retry());
  }

  private channel(scope: Dataset) {
    const query = computed<InsightQuery | null>(() => {
      const w = this.store.week();
      return w && this.started() ? { scope, date_from: w.from, date_to: w.to, compare: 'prev', noise: 'hide' } : null;
    });
    return createLoader(query, (q) => this.api.insight(q), '');
  }

  private facets(pick: (q: BacklogQueries) => PeriodQuery): Loader<PeriodQuery, Facets> {
    const query: Signal<PeriodQuery | null> = computed(() => {
      const q = this.queries();
      return q ? pick(q) : null;
    });
    return createLoader(query, (q) => this.api.facets(q), 'Open tickets could not be loaded.');
  }
}
