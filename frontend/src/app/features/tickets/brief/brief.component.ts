import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideAppWindow, lucideArrowLeft, lucideCalendarDays, lucideCircleAlert, lucideRotateCw, lucideTag, lucideTriangleAlert, lucideZoomIn,
} from '@ng-icons/lucide';
import { InsightQuery, Scope, SeriesPoint, TicketFilters } from '../models';
import { DateRange, latestCompleteWeek, rangeLabel } from '../state/period';
import { ExclusionsStore } from '../state/exclusions-store';
import { TicketsStore } from '../state/tickets-store';
import { fmtInt, hostWidth } from '../ui/chart-math';
import { sharedView, toQueryParams } from '../state/view-state';
import { ColumnChartComponent } from '../ui/column-chart.component';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { HeatmapComponent } from '../ui/heatmap.component';
import { KpiTileComponent } from '../ui/kpi-tile.component';
import { AiSummaryComponent } from './ai-summary.component';
import { CardComponent } from '../ui/card.component';
import { DeckNarrative } from '../present/deck-narrative';
import { comparisonFlags, coverageFlags } from '../state/coverage';
import {
  GlanceItem, bucketRange, comparedRange, contextNote, emptyCopy, glance, kpiTiles, optionalRankings, tileTarget,
} from './brief-model';
import { BriefSkeletonComponent } from './brief-skeleton.component';
import { FindingsComponent } from './findings.component';
import { RankingsComponent } from './rankings.component';
import { ResolutionPanelComponent } from './resolution-panel.component';

type BriefState = 'error' | 'loading' | 'empty' | 'ready';

/** A bucket drill: where we came from, so the chip can return there. */
interface Drill {
  prev: DateRange;
  prevLabel: string;
  narrowed: DateRange;
}

const UNIT = { day: 'day', week: 'week', month: 'month' } as const;
/** Container widths: phone layout at or below this; the gutter between the KPI column and What changed. */
const PHONE_MAX = 520;
const GUTTER = 20;
/** Room the hero's delta chip needs beside its sparkline, and the widest the sparkline gets. */
const DELTA_ROOM = 150;
const SPARK_MAX = 360;
const sameRange = (a: DateRange, b: DateRange): boolean => a.from === b.from && a.to === b.to;

/** Brief: the week (or any period) as a story: headline numbers, what changed, volume, where, when, how fast. */
@Component({
  selector: 'app-tickets-brief',
  standalone: true,
  imports: [
    RouterLink, NgIcon, KpiTileComponent, ColumnChartComponent, HeatmapComponent, EmptyStateComponent,
    CardComponent, FindingsComponent, RankingsComponent, ResolutionPanelComponent, AiSummaryComponent,
    BriefSkeletonComponent,
  ],
  providers: [
    provideIcons({
      lucideAppWindow, lucideArrowLeft, lucideCalendarDays, lucideCircleAlert, lucideRotateCw, lucideTag, lucideTriangleAlert, lucideZoomIn,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="brief" [attr.aria-busy]="store.overviewLoading()" aria-label="Brief">
      @if (state() === 'loading' || back() || lede().length || flags().length) {
        <div class="context">
          @if (back(); as b) {
            <button type="button" class="back enter" (click)="goBack()">
              <ng-icon name="lucideArrowLeft" size="15" aria-hidden="true" />Back to {{ b.prevLabel }}
            </button>
          }
          @if (lede().length) {
            <p class="lede">@for (part of lede(); track $index) {<span>{{ part }}</span>}</p>
          } @else if (state() === 'loading') {
            <span class="lede-sk" aria-hidden="true"></span>
          }
          @for (f of flags(); track f; let i = $index) {
            <a class="flag enter" [style.--i]="i" routerLink="/tickets/settings" [queryParams]="sourcesParams()">
              <ng-icon name="lucideTriangleAlert" size="15" aria-hidden="true" />{{ f }}
            </a>
          }
        </div>
      }

      @switch (state()) {
        @case ('error') {
          <div class="error enter" role="alert">
            <ng-icon name="lucideCircleAlert" size="22" aria-hidden="true" />
            <div>
              <h2>The brief could not be loaded</h2>
              <p>{{ store.overviewError() }}</p>
            </div>
            <button type="button" class="btn" (click)="store.retry()">
              <ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry
            </button>
          </div>
        }
        @case ('loading') {
          <p class="visually-hidden" role="status">Loading the brief...</p>
          <app-brief-skeleton />
        }
        @case ('empty') {
          <tk-empty-state class="enter" [title]="empty().title" [text]="empty().text">
            @if (canJump()) {
              <button type="button" class="btn btn-primary" (click)="store.setRange(latestWeek())">Jump to latest week with data</button>
            }
            <a class="btn" routerLink="/tickets/settings" [queryParams]="sourcesParams()">Data sources</a>
          </tk-empty-state>
        }
        @case ('ready') {
          @if (store.overview(); as d) {
            <div class="content" [class.busy]="refreshing()">
              <div class="top">
                <div class="kpis" [class.hero]="hero()">
                  @for (t of tiles(); track t.key; let i = $index; let first = $first) {
                    <tk-kpi-tile class="enter" [style.--i]="i" [sparkWidth]="first && hero() ? heroSpark() : 96"
                      [label]="t.label" [value]="t.value" [format]="t.format" [deltaPct]="t.deltaPct" [deltaAbs]="t.deltaAbs"
                      [showDelta]="t.showDelta" [goodWhen]="t.goodWhen" [spark]="first || !phone() ? t.spark : []"
                      [hint]="t.hint" [accent]="t.accent" (pick)="openTile(t.key)" />
                  }
                </div>
                <tk-card class="enter" [style.--i]="2" title="What changed" [sub]="findingsSub()">
                  <app-brief-findings [style.flex]="glance().length ? d.findings.length + ' 1 0' : null" [findings]="d.findings" (pick)="explore($event)" />
                  @if (glance().length) {
                    <ul class="glance" aria-label="At a glance" [style.flex]="glance().length + ' 1 0'">
                      @for (g of glance(); track g.kind; let i = $index) {
                        <li class="enter" [style.--i]="d.findings.length + i">
                          <span class="g-icon" aria-hidden="true"><ng-icon [name]="glanceIcon[g.kind]" size="18" /></span>
                          <span><span class="g-label">{{ g.label }}</span> {{ g.value }}</span>
                        </li>
                      }
                    </ul>
                  }
                </tk-card>
              </div>

              <tk-card class="enter" [style.--i]="3" title="Volume" [sub]="volumeSub()">
                @if (d.series.length > 1) {
                  <span card-actions class="hint"><ng-icon name="lucideZoomIn" size="14" aria-hidden="true" />Select a bar to zoom in</span>
                }
                <tk-column-chart [points]="d.series" [height]="260" [label]="'Tickets per ' + unit() + ', ' + d.period.label"
                  (pick)="narrow($event)" />
              </tk-card>

              <div class="cards">
                <app-brief-rankings [insight]="d" [scope]="shownScope()" [noiseHidden]="store.view().noise === 'hide'"
                  (explore)="explore($event)" />
                @if (d.resolution; as r) {
                  <tk-card class="enter" [style.--i]="7" title="Time to resolve" sub="Tickets opened this period that are resolved or closed">
                    <app-brief-resolution [resolution]="r" />
                  </tk-card>
                }
                <tk-card class="enter" [style.--i]="8" [class.wide]="whenWide()" title="When" sub="Tickets opened by weekday and hour">
                  <tk-heatmap [heatmap]="d.heatmap" />
                </tk-card>
                <tk-card class="wide enter" [style.--i]="8" title="AI summary" sub="A short text for your huddle, from this period's numbers">
                  <app-brief-ai-summary [query]="aiQuery()" (generated)="deckNarrative.remember($event)" />
                </tk-card>
              </div>
            </div>
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .brief { display: flex; flex-direction: column; gap: var(--s4); container: brief / inline-size; }
    .context { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2) var(--s3); min-height: 32px; }
    /* two parts, no divider glyph: the comparison wraps cleanly onto its own line when space runs out */
    .lede { display: flex; flex-wrap: wrap; gap: 2px var(--s4); margin: 0; color: var(--ink-3); font-size: var(--t-body); }
    .lede span:first-child { color: var(--ink); }
    .lede-sk {
      width: min(440px, 70%); height: 14px; border-radius: 7px;
      background: linear-gradient(100deg, var(--panel) 30%, var(--raise) 50%, var(--panel) 70%) 0 0 / 300% 100%;
    }
    .back, .flag {
      display: inline-flex; align-items: center; gap: var(--s1); min-height: 32px; padding: 4px 12px;
      border-radius: 999px; font-size: var(--t-small); font-weight: 500; white-space: nowrap;
      box-shadow: var(--neu-key);
      transition: border-color var(--dur-1, 140ms) var(--ease-out, ease-out), box-shadow var(--dur-2, 240ms) var(--ease-out, ease-out),
        transform var(--dur-1, 140ms) var(--ease-out, ease-out);
    }
    .back ng-icon, .flag ng-icon { transition: transform var(--dur-2, 240ms) var(--ease-key, ease-out); }
    .back { border: 1px solid var(--line-strong); background: var(--raise); color: var(--ink); cursor: pointer; }
    .flag { border: 1px solid transparent; background: var(--amber-tint); color: var(--warn); }
    @media (hover: hover) {
      .back:hover { border-color: var(--ring); transform: translateY(-1px); }
      .flag:hover { border-color: var(--warn); transform: translateY(-1px); }
      .back:hover ng-icon { transform: translateX(-2px); }
      .flag:hover ng-icon { transform: scale(1.1); }
    }
    .back:active, .flag:active { transform: scale(0.97); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .back:focus-visible, .flag:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    /* answers under 180ms never dim; slower ones fade the old numbers until the new ones land */
    .content { display: flex; flex-direction: column; gap: var(--ta-gap); transition: opacity var(--dur-2, 240ms) var(--ease-out, ease-out); }
    .content.busy { opacity: 0.6; transition-delay: 180ms; }
    .top { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: var(--ta-gap); align-items: stretch; }
    /* tiles share the row height so the column ends level with What changed */
    .kpis { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); grid-auto-rows: 1fr; gap: var(--ta-gap); }
    .kpis.hero > :first-child { grid-column: span 2; --t-kpi: 52px; }
    .cards { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--ta-gap); align-items: stretch; }
    .cards > .wide { grid-column: 1 / -1; }
    .hint { display: inline-flex; align-items: center; gap: 6px; color: var(--ink-3); font-size: var(--t-small); white-space: nowrap; }
    @media (hover: none) { .hint { display: none; } }
    /* quiet periods: plain facts continue the findings list as rows of the same height, filling the card */
    .glance { display: flex; flex-direction: column; margin: 0 calc(-1 * var(--s2)); padding: 0; list-style: none; }
    .glance li {
      display: flex; flex: 1 1 auto; align-items: center; gap: var(--s3); max-height: 112px; padding: 12px var(--s2);
      border-top: 1px solid var(--line-soft); color: var(--ink-2); font-size: var(--t-body); line-height: 1.4;
    }
    .g-icon { flex: none; display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: var(--r1); background: var(--raise); color: var(--ink-3); }
    .g-icon ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) { .glance li:hover .g-icon ng-icon { transform: scale(1.1); } }
    .g-label { color: var(--ink-3); }
    .error {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--s3); padding: var(--s5);
      border: 1px solid var(--danger); border-radius: var(--r3); background: var(--danger-tint); color: var(--danger);
      box-shadow: var(--neu-raised);
    }
    .error div { flex: 1; min-width: 12em; }
    .error h2 { color: var(--ink); font-size: var(--t-h2); font-weight: 600; }
    .error p { margin: 2px 0 0; color: var(--ink-2); font-size: var(--t-body); }
    @media (prefers-reduced-motion: no-preference) {
      .lede-sk { animation: sweep 1.6s var(--ease-in-out, ease-in-out) infinite; }
    }
    @keyframes sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
    @container brief (max-width: 1000px) {
      .top { grid-template-columns: minmax(0, 1fr); }
      .kpis { grid-auto-rows: auto; }
    }
    @container brief (max-width: 760px) {
      .cards { grid-template-columns: minmax(0, 1fr); }
    }
    /* phones: two tile columns under a full-width hero, tighter tiles, the lede stacked */
    @container brief (max-width: 520px) {
      .kpis { gap: 12px; --ta-pad: 16px; --t-kpi: 28px; }
      .kpis.hero > :first-child { --t-kpi: 36px; }
      .lede span + span { font-size: var(--t-small); }
      .lede-sk {
        width: 100%; height: 38px;
        mask-image: linear-gradient(#000 0 14px, transparent 14px 24px, #000 24px 38px);
      }
      .error { padding: var(--s4); }
    }
  `,
})
export class BriefComponent {
  protected readonly store = inject(TicketsStore);
  private readonly exclusions = inject(ExclusionsStore);
  private readonly router = inject(Router);

  constructor() {
    this.exclusions.loadList(); // the note names excluded topics among what it left out
  }

  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  /** Hands the generated narrative to the deck's Takeaways slide. */
  protected readonly deckNarrative = inject(DeckNarrative);

  protected readonly state = computed<BriefState>(() => {
    const data = this.store.overview();
    if (!data) return this.store.overviewError() ? 'error' : 'loading';
    return data.totals.total === 0 ? 'empty' : 'ready';
  });
  /** A newer request is in flight over data already shown: dim it rather than flash skeletons. */
  protected readonly refreshing = computed(() => this.store.overviewLoading() && this.store.overview() !== null);

  /**
   * The scope the shown numbers answer. The URL scope changes at once, the data a moment later; reading
   * the scope only when the data changes keeps the layout (tiles, cards) and the numbers in one step.
   * Stale responses never land (the loader switches to the newest query), so this is the loaded scope.
   */
  protected readonly shownScope = computed<Scope>(() => {
    this.store.overview();
    return untracked(() => this.store.view().scope);
  });

  protected readonly tiles = computed(() => {
    const data = this.store.overview();
    return data ? kpiTiles(data, this.shownScope(), this.store.today()) : [];
  });
  protected readonly hero = computed(() => this.tiles().length % 2 === 1);

  private readonly width = hostWidth(1100);
  /** Phones: two narrow tile columns, so only the hero keeps its sparkline. */
  protected readonly phone = computed(() => this.width() <= PHONE_MAX);
  /** The hero sparkline fills the room its delta chip leaves, within readable bounds. */
  protected readonly heroSpark = computed(() => {
    const w = this.width();
    const column = w > 1000 ? ((w - GUTTER) * 7) / 12 : w;
    const pad = this.phone() ? 16 : 24;
    return Math.round(Math.min(SPARK_MAX, Math.max(96, column - pad * 2 - 2 - DELTA_ROOM)));
  });
  protected readonly unit = computed(() => UNIT[this.store.overview()?.period.granularity ?? 'day']);
  protected readonly volumeSub = computed(() => `Tickets per ${this.unit()}, issues and enquiries stacked`);

  /** Totals with the alerts/facilities note, and what they are compared with. */
  protected readonly lede = computed<string[]>(() => {
    const data = this.store.overview();
    if (!data || this.state() !== 'ready') return [];
    const note = contextNote(data, this.exclusions.topics().length > 0);
    const totals = `${fmtInt(data.totals.total)} tickets${note ? `, ${note}` : ''}`;
    const compared = comparedRange(data);
    return compared ? [totals, `Compared with ${rangeLabel(compared)}`] : [totals];
  });
  /** Quiet periods (three findings or fewer) also get a few plain facts, so the card does not end in space. */
  protected readonly glance = computed(() => {
    const data = this.store.overview();
    return data && data.findings.length <= 3 ? glance(data) : [];
  });
  protected readonly glanceIcon: Record<GlanceItem['kind'], string> = {
    busiest: 'lucideCalendarDays', topic: 'lucideTag', application: 'lucideAppWindow',
  };
  protected readonly findingsSub = computed(() =>
    this.store.overview()?.period.compare === 'none'
      ? 'What stood out this period. Select one to explore it.'
      : 'Against the comparison period. Select one to explore it.',
  );
  /**
   * When closes the half-width rows: beside the last card when that card sits alone in its row, full
   * width when the cards before it fill whole rows. The AI summary is always the full-width closing card.
   */
  protected readonly whenWide = computed(() => {
    const data = this.store.overview();
    if (!data) return false;
    const optional = optionalRankings(data, this.shownScope());
    const before = 2 + Number(optional.teams) + Number(optional.departments) + Number(data.resolution !== null);
    return before % 2 === 0;
  });
  protected readonly flags = computed(() => {
    const data = this.store.overview();
    if (!data || this.state() !== 'ready') return [];
    const scope = this.shownScope();
    return [...coverageFlags(data, scope, this.store.today()), ...comparisonFlags(data, scope, this.store.sources())];
  });
  protected readonly empty = computed(() => {
    const data = this.store.overview();
    return data ? emptyCopy(data, this.shownScope()) : { title: '', text: '' };
  });

  protected readonly latestWeek = computed(() => latestCompleteWeek(this.store.today(), this.store.dataThrough()));
  protected readonly canJump = computed(
    () => this.store.dataThrough() !== null && !sameRange(this.latestWeek(), this.store.range()),
  );
  protected readonly sourcesParams = computed(() => ({ ...this.store.sharedParams(), section: 'sources' }));

  protected readonly aiQuery = computed<InsightQuery>(() => {
    const v = this.store.view();
    return { scope: v.scope, date_from: v.from, date_to: v.to, compare: v.compare, noise: v.noise };
  });

  private readonly drills = signal<Drill[]>([]);
  /** The way back from a bucket drill, while the period is still the drilled one. */
  protected readonly back = computed(() => {
    const last = this.drills().at(-1);
    return last && sameRange(last.narrowed, this.store.range()) ? last : null;
  });

  protected explore(filter: TicketFilters): void {
    this.store.exploreWith(filter);
  }

  /** A KPI tile opens the tickets behind it: kind tiles filter by kind, dataset tiles switch scope. */
  protected openTile(key: string): void {
    const target = tileTarget(key);
    if (target.scope === null) {
      this.store.exploreWith(target.filters);
      return;
    }
    const next = { ...sharedView(this.store.view()), scope: target.scope };
    this.router.navigate(['/tickets/explore'], { queryParams: toQueryParams(next) });
  }

  /** After a drill from far down the page, bring the top of the Brief (and its Back chip) into view. */
  private revealTop(): void {
    const el = this.host.nativeElement;
    if (el.getBoundingClientRect().top >= 0) return;
    const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  }

  /** Narrow the period to a clicked volume bucket, remembering the way back. */
  protected narrow(point: SeriesPoint): void {
    const data = this.store.overview();
    if (!data) return;
    const range = bucketRange(point.key, data.period.granularity, data.period);
    const current = this.store.range();
    if (sameRange(range, current)) return;
    const live = this.back() ? this.drills() : [];
    this.drills.set([...live, { prev: current, prevLabel: this.store.rangeLabel(), narrowed: range }]);
    this.store.setRange(range);
    this.revealTop();
  }

  protected goBack(): void {
    const last = this.back();
    if (!last) return;
    this.drills.update((list) => list.slice(0, -1));
    this.store.setRange(last.prev);
  }
}
