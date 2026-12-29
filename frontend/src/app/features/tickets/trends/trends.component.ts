import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCalendarRange, lucideCircleAlert, lucideRotateCw, lucideTriangleAlert } from '@ng-icons/lucide';
import { CardComponent } from '../ui/card.component';
import { comparedRange, contextNote, emptyCopy, rankTotal } from '../brief/brief-model';
import { coverageFlags } from '../state/coverage';
import { TicketsApi } from '../data/tickets-api';
import { InsightQuery } from '../models';
import { createLoader } from '../state/loader';
import { daysBetween, parseIso, rangeDays, rangeLabel } from '../state/period';
import { TicketsStore } from '../state/tickets-store';
import { BarListComponent } from '../ui/bar-list.component';
import { fmt1, fmtInt } from '../ui/chart-math';
import { CountUpDirective } from '../../../core/count-up.directive';
import { DeltaChipComponent } from '../ui/delta-chip.component';
import { EmptyStateComponent } from '../ui/empty-state.component';
import { HeatmapComponent } from '../ui/heatmap.component';
import { LineChartComponent } from '../ui/line-chart.component';
import { MixChartComponent } from './mix-chart.component';
import { ResolutionTrendComponent } from './resolution-trend.component';
import { ServiceQualityComponent } from './service-quality.component';
import { TopicMultiplesComponent } from './topic-multiples.component';
import {
  ChannelStatus, UNIT, channelNote, channelSplit, channelStatusOf, completeWindow, coverageOf, emptyRanges,
  incompleteNote, isShortRange, issueShare, mixNote, periodPhrase, quickRanges, scopeSpan, topicTrends, volumeLines, volumeSummary,
} from './trends-model';

const HIDE_KEY = 'tickets.trends.hideIncomplete';

type TrendsState = 'error' | 'loading' | 'empty' | 'ready';

/** Trends: the long view for management: volume against last year, topic movers, mix, where, when, how fast. */
@Component({
  selector: 'app-tickets-trends',
  standalone: true,
  imports: [
    RouterLink, NgIcon, CardComponent, BarListComponent, DeltaChipComponent, EmptyStateComponent, HeatmapComponent,
    LineChartComponent, MixChartComponent, ResolutionTrendComponent, ServiceQualityComponent, TopicMultiplesComponent, CountUpDirective,
  ],
  providers: [provideIcons({ lucideCalendarRange, lucideCircleAlert, lucideRotateCw, lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="trends" [attr.aria-busy]="store.overviewLoading()" aria-label="Trends">
      @if (short()) {
        <div class="notice" role="note">
          <ng-icon name="lucideCalendarRange" size="20" aria-hidden="true" />
          <div class="notice-text">
            <h2>This period is too short to show a trend</h2>
            <p>{{ store.rangeLabel() }} covers {{ days() }} {{ days() === 1 ? 'day' : 'days' }}. Trends read best over eight weeks or more.</p>
          </div>
          <div class="quick">
            @for (q of quick(); track q.key; let first = $first) {
              <button type="button" class="btn" [class.btn-primary]="first" (click)="store.applyPreset(q.key)">{{ q.label }}</button>
            }
          </div>
        </div>
      }
      @if (state() === 'loading' || lede() || flags().length) {
        <div class="context">
          @if (lede()) {<p class="lede">{{ lede() }}</p>} @else if (state() === 'loading') {<span class="lede-sk" aria-hidden="true"></span>}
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
            <div><h2>Trends could not be loaded</h2><p>{{ store.overviewError() }}</p></div>
            <button type="button" class="btn" (click)="store.retry()"><ng-icon name="lucideRotateCw" size="15" aria-hidden="true" />Retry</button>
          </div>
        }
        @case ('loading') {
          <p class="visually-hidden" role="status">Loading trends...</p>
          <div class="sk-stack" aria-hidden="true">
            <span class="sk vol"><i class="t"></i><i class="s"></i></span>
            <span class="sk topics"><i class="t"></i><i class="s"></i></span>
            <span class="sk mix"><i class="t"></i><i class="s"></i></span>
          </div>
        }
        @case ('empty') {
          <tk-empty-state class="enter" [title]="empty().title" [text]="empty().text">
            @for (o of emptyOptions(); track o.label; let first = $first) {
              <button type="button" class="btn" [class.btn-primary]="first" (click)="store.setRange(o.range)">{{ o.label }}</button>
            }
            <a class="btn" routerLink="/tickets/settings" [queryParams]="sourcesParams()">Data sources</a>
          </tk-empty-state>
        }
        @case ('ready') {
          @if (store.overview(); as d) {
            <div class="content" [class.busy]="refreshing()">
              <tk-card class="enter" title="Volume" [sub]="'Tickets per ' + unit() + ', ' + d.period.label">
                <button card-actions type="button" class="switch" role="switch" [attr.aria-checked]="hideIncomplete()" (click)="toggleIncomplete()"
                  [title]="'Leave out the ' + unit() + 's the period or the data only partly covers, on every chart'">
                  <span class="track" aria-hidden="true"><span class="thumb"></span></span>Hide incomplete {{ unit() }}s
                </button>
                <div class="headline">
                  <span class="total" [appCountUp]="d.totals.total"></span>
                  <span class="unit">tickets {{ phrase() }}</span>
                  @if (summary(); as s) {
                    <span class="vs">
                      @if (s.pct !== null || s.abs !== null) {<tk-delta [pct]="s.pct" [abs]="s.abs" />}<span>{{ s.against }}</span>
                      @if (s.prev !== null) {<span class="was"><b>{{ fmt(s.prev) }}</b> tickets, {{ s.prevRange }}</span>}
                    </span>
                  }
                </div>
                <tk-line-chart [labels]="labels()" [series]="volume()" [height]="280" [label]="'Tickets per ' + unit() + ', ' + d.period.label" />
                @if (summary()?.caveat; as caveat) {<p class="foot caveat">{{ caveat }}</p>}
                @if (summary()?.through; as through) {<p class="foot">{{ through }}. The days after it are not in every dataset yet.</p>}
                @if (volumeNote()) {<p class="foot">{{ volumeNote() }}</p>}
              </tk-card>

              @if (topics().length) {
                <tk-card class="enter" [style.--i]="1" title="Topic trends" [sub]="topicsSub()">
                  <app-trends-topic-multiples [topics]="topics()" [labels]="windowLabels()" [unit]="unit()" (pick)="store.exploreWith({ topic: $event })" />
                </tk-card>
              }

              <tk-card class="enter" [style.--i]="2" title="Mix" sub="How the make-up of demand moves over the period">
                <app-trends-mix [labels]="labels()" [share]="share()" [overallShare]="overallShare()" [unit]="unit()"
                  [channel]="channel()" [channelStatus]="channelStatus()" [channelError]="walkups.error() ?? ''"
                  [channelNote]="channelText()" [note]="mixFootnote()" (retry)="walkups.retry()" />
              </tk-card>

              <div class="row where" [class.with-departments]="showDepartments()">
                @if (showDepartments()) {
                  <tk-card class="enter" [style.--i]="3" title="Departments" [sub]="departmentsSub()">
                    <tk-bar-list [rows]="d.departments" [limit]="10" [total]="rankTotal(d.departments)" [numbered]="true"
                      [showSplit]="false" [showShare]="false" [showDelta]="compared()" [goodWhen]="'neutral'" label="Incidents by department"
                      (pick)="store.exploreWith({ department: $event })" />
                  </tk-card>
                }
                <tk-card class="enter" [style.--i]="4" title="When" sub="Tickets opened by weekday and hour, across the whole period">
                  <tk-heatmap [heatmap]="d.heatmap" />
                  <p class="repeat">
                    <span class="k">Repeat contacts</span>
                    <span class="big">{{ pct(d.repeat.share) }}</span>
                    <span class="detail">
                      of tickets were a caller's third or later within 30 days: <b>{{ fmt(d.repeat.tickets) }}</b>
                      {{ plural(d.repeat.tickets, 'ticket') }} from <b>{{ fmt(d.repeat.callers) }}</b> {{ plural(d.repeat.callers, 'caller') }}
                    </span>
                  </p>
                </tk-card>
              </div>

              <tk-card class="enter" [style.--i]="5" title="Service quality" [sub]="serviceSub()">
                <app-trends-service [service]="d.service" [series]="series()" [points]="servicePoints()" [unit]="unit()" [against]="serviceAgainst()" />
              </tk-card>

              @if (d.resolution; as r) {
                <tk-card class="enter" [style.--i]="6" title="Time to resolve" sub="Incidents opened in the period that are resolved or closed">
                  <app-trends-resolution [resolution]="r" [series]="series()" [unit]="unit()" />
                </tk-card>
              }
            </div>
          }
        }
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .trends { display: flex; flex-direction: column; gap: var(--s4); container: trends / inline-size; }
    .notice {
      display: flex; align-items: center; gap: var(--s3); padding: var(--s4) var(--s5);
      border: 1px solid var(--line-strong); border-radius: var(--r3); background: var(--duty-tint); color: var(--duty-hover);
      box-shadow: var(--neu-raised);
    }
    .notice-text { flex: 1; min-width: 0; }
    .notice h2 { color: var(--ink); font-size: var(--t-h2); font-weight: 600; }
    .notice p { margin: 2px 0 0; color: var(--ink-2); font-size: var(--t-body); }
    .quick { display: flex; flex-wrap: wrap; gap: var(--s2); }
    .context { display: flex; flex-wrap: wrap; align-items: center; gap: var(--s2) var(--s3); min-height: 32px; }
    .lede { margin: 0; color: var(--ink-2); font-size: var(--t-body); }
    .flag {
      display: inline-flex; align-items: center; gap: var(--s1); min-height: 32px; padding: 4px 12px; border-radius: 999px;
      border: 1px solid transparent; background: var(--amber-tint); color: var(--warn);
      font-size: var(--t-small); font-weight: 500; box-shadow: var(--neu-key);
      transition: border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .flag ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    @media (hover: hover) {
      .flag:hover { border-color: var(--warn); transform: translateY(-1px); }
      .flag:hover ng-icon { transform: scale(1.1); }
    }
    .flag:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .flag:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    /* answers under 180ms never dim; slower ones fade the old numbers until the new ones land */
    .content { display: flex; flex-direction: column; gap: var(--ta-gap); transition: opacity var(--dur-2, 240ms) var(--ease-out, ease-out); }
    .content.busy { opacity: 0.6; transition-delay: 180ms; }
    .headline { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px var(--s2); margin-top: calc(-1 * var(--s1)); }
    .total, .big {
      color: var(--ink); font-family: var(--font-figure); font-size: var(--t-stat, 32px); font-weight: var(--w-figure); line-height: 1.1;
      letter-spacing: -0.02em; font-variant-numeric: tabular-nums;
    }
    .unit { color: var(--ink-3); font-size: var(--t-body); }
    .vs { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-left: var(--s2); color: var(--ink-3); font-size: var(--t-small); }
    .foot { margin: 0; color: var(--ink-3); font-size: var(--t-small); }
    .was { color: var(--ink-3); font-size: 12px; }
    .was b { color: var(--ink-2); font-family: var(--font-mono); font-weight: 600; }
    .switch {
      display: inline-flex; align-items: center; gap: var(--s2); height: var(--ta-ctl-h); padding: 0 var(--s1);
      border: 0; border-radius: var(--r1); background: transparent; color: var(--ink-2); font: inherit; font-size: var(--t-small); cursor: pointer;
    }
    .switch:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .track {
      position: relative; width: 30px; height: 18px; border-radius: 999px; background: var(--line-strong); flex: none;
      box-shadow: var(--neu-inset); transition: background var(--dur-2) var(--ease-out);
    }
    .thumb {
      position: absolute; top: 2px; left: 2px; width: 14px; height: 14px; border-radius: 50%; background: var(--ink-2);
      box-shadow: var(--neu-key); transition: transform var(--dur-2) var(--ease-key), background var(--dur-2) var(--ease-out);
    }
    .switch[aria-checked='true'] .track { background: var(--duty); }
    .switch[aria-checked='true'] .thumb { transform: translateX(12px); background: var(--duty-ink); }
    @media (hover: hover) { .switch:hover { color: var(--ink); } }
    .foot.caveat { color: var(--ink-2); }
    .row { display: grid; gap: var(--ta-gap); align-items: stretch; }
    .where.with-departments { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .repeat {
      display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: baseline; gap: 2px var(--s3);
      margin: auto 0 0; padding-top: var(--s4); border-top: 1px solid var(--line-soft);
    }
    .repeat .k { grid-column: 1 / -1; color: var(--ink-3); font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; }
    .detail { color: var(--ink-2); font-size: var(--t-small); line-height: 1.5; }
    .detail b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .error {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--s3); padding: var(--s5);
      border: 1px solid var(--danger); border-radius: var(--r3); background: var(--danger-tint); color: var(--danger);
      box-shadow: var(--neu-raised);
    }
    .error div { flex: 1; min-width: 12em; }
    .error h2 { color: var(--ink); font-size: var(--t-h2); font-weight: 600; }
    .error p { margin: 2px 0 0; color: var(--ink-2); font-size: var(--t-body); }
    /* skeleton blocks follow the ready cards (Volume, Topic trends, Mix); the sweep starts after 150ms */
    .sk-stack { display: flex; flex-direction: column; gap: var(--ta-gap); }
    .sk, .lede-sk { background: linear-gradient(100deg, var(--panel) 30%, var(--raise) 50%, var(--panel) 70%) 0 0 / 300% 100%; }
    .sk { display: flex; flex-direction: column; gap: 10px; padding: var(--ta-pad); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised); }
    .sk i { display: block; height: 12px; width: 45%; max-width: 280px; border-radius: 6px; background: var(--line); }
    .sk i.t { width: 120px; height: 16px; }
    .sk.vol { height: 473px; }
    .sk.topics { height: 480px; }
    .sk.mix { height: 400px; }
    .lede-sk { width: min(520px, 75%); height: 14px; border-radius: 7px; }
    @media (prefers-reduced-motion: no-preference) {
      .sk-stack { animation: sk-in 200ms ease-out 150ms both; }
      .sk, .lede-sk { animation: sweep 1.6s var(--ease-in-out, ease-in-out) infinite; }
    }
    @keyframes sk-in { from { opacity: 0; } }
    @keyframes sweep { from { background-position: 100% 0; } to { background-position: 0 0; } }
    @container trends (max-width: 1000px) {
      .where.with-departments { grid-template-columns: minmax(0, 1fr); }
      .notice { flex-wrap: wrap; }
    }
    @container trends (max-width: 520px) {
      .notice { padding: var(--s4); }
      .vs { flex-basis: 100%; margin-left: 0; }
      .error { padding: var(--s4); }
      .sk.vol { height: 495px; }
      .sk.topics { height: 680px; }
      .sk.mix { height: 500px; }
      .lede-sk {
        width: 100%; height: 38px;
        mask-image: linear-gradient(#000 0 14px, transparent 14px 24px, #000 24px 38px);
      }
    }
  `,
})
export class TrendsComponent {
  protected readonly store = inject(TicketsStore);
  private readonly api = inject(TicketsApi);
  protected readonly fmt = fmtInt;
  protected readonly rankTotal = rankTotal;

  protected readonly state = computed<TrendsState>(() => {
    const data = this.store.overview();
    if (!data) return this.store.overviewError() ? 'error' : 'loading';
    return data.totals.total === 0 ? 'empty' : 'ready';
  });
  protected readonly refreshing = computed(() => this.store.overviewLoading() && this.store.overview() !== null);

  // ---- period ----
  protected readonly days = computed(() => rangeDays(this.store.range()));
  protected readonly short = computed(() => isShortRange(this.store.range()));
  protected readonly quick = computed(() => quickRanges(this.store.today(), this.store.dataThrough(), this.store.range(), this.store.fyMonth()));
  /** For an empty period: ranges that end at the latest data, so they are known to hold tickets. */
  protected readonly emptyOptions = computed(() => emptyRanges(this.store.dataThrough(), this.store.range()));
  protected readonly sourcesParams = computed(() => ({ ...this.store.sharedParams(), section: 'sources' }));

  // ---- context ----
  protected readonly lede = computed(() => {
    const d = this.store.overview();
    if (!d || this.state() !== 'ready') return '';
    const note = contextNote(d);
    const range = comparedRange(d);
    const compared = range ? `, compared with ${rangeLabel(range)}` : '';
    return `${fmtInt(d.totals.total)} tickets${note ? `, ${note}` : ''}${compared}`;
  });
  protected readonly flags = computed(() => {
    const d = this.store.overview();
    return d && this.state() === 'ready' ? coverageFlags(d, this.store.view().scope, this.store.today()) : [];
  });
  protected readonly empty = computed(() => {
    const d = this.store.overview();
    return d ? emptyCopy(d, this.store.view().scope) : { title: '', text: '' };
  });

  // ---- volume ----
  private readonly coverage = computed(() => coverageOf(this.store.sources()));
  /** Where the scope has data: buckets outside it are blank, never zero. */
  private readonly span = computed(() => scopeSpan(this.coverage(), this.store.view().scope));
  private readonly allSeries = computed(() => this.store.overview()?.series ?? []);
  private readonly granularity = computed(() => this.store.overview()?.period.granularity ?? 'month');
  protected readonly unit = computed(() => UNIT[this.granularity()]);
  /** Hide incomplete: every chart drops the partly covered buckets at either end of the period. */
  protected readonly hideIncomplete = signal(localStorage.getItem(HIDE_KEY) === '1');
  private readonly shown = computed(() =>
    this.hideIncomplete() ? this.window() : { start: 0, end: this.allSeries().length },
  );
  protected readonly series = computed(() => this.allSeries().slice(this.shown().start, this.shown().end));
  protected readonly servicePoints = computed(() =>
    (this.store.overview()?.service.series ?? []).slice(this.shown().start, this.shown().end),
  );
  protected readonly labels = computed(() => this.series().map((p) => p.label));
  protected readonly phrase = computed(() => periodPhrase(this.store.preset(), this.store.overview()?.period.label ?? ''));
  protected readonly volume = computed(() => {
    const p = this.store.overview()?.period;
    const shift = p?.date_from && p.prev_from ? daysBetween(parseIso(p.date_from), parseIso(p.prev_from)) : null;
    return volumeLines(this.series(), p?.compare ?? 'none', this.granularity(), this.span(), shift);
  });
  protected readonly summary = computed(() => {
    const d = this.store.overview();
    return d ? volumeSummary(d, this.store.view().scope, this.coverage(), this.store.today()) : null;
  });
  protected readonly volumeNote = computed(() => {
    const all = this.allSeries();
    const { start, end } = this.shown();
    const hidden = [...all.slice(0, start), ...all.slice(end)].map((p) => p.label);
    const note = incompleteNote(this.series(), this.granularity(), this.span(), this.store.overview()?.period ?? null);
    return hidden.length ? `Hidden as incomplete: ${hidden.join(', ')}. ${note}`.trim() : note;
  });

  // ---- topics ----
  private readonly window = computed(() => completeWindow(this.allSeries(), this.granularity(), this.span()));
  protected readonly windowLabels = computed(() =>
    this.allSeries().slice(this.window().start, this.window().end).map((p) => p.label),
  );
  protected readonly topics = computed(() =>
    topicTrends(this.store.overview()?.topic_series ?? [], this.allSeries(), this.granularity(), this.span()),
  );
  protected readonly topicsSub = computed(() => {
    const l = this.windowLabels();
    const span = l.length > 1 ? `${l[0]} to ${l[l.length - 1]}` : (l[0] ?? '');
    const how = 'Each chart has its own scale; the badge compares the last third with the first.';
    return `Top ${this.topics().length} topics per ${this.unit()}, ${span}. ${how} Select one to explore it.`;
  });

  // ---- mix ----
  protected readonly share = computed(() => issueShare(this.series()));
  protected readonly mixFootnote = computed(() =>
    mixNote(this.series(), this.granularity(), this.span(), this.store.overview()?.period ?? null),
  );
  protected readonly overallShare = computed(() => {
    const t = this.store.overview()?.totals;
    return t && t.total > 0 ? Math.round((t.issues / t.total) * 1000) / 10 : null;
  });
  private readonly walkupQuery = computed<InsightQuery | null>(() => {
    const p = this.store.overview()?.period;
    if (!p?.date_from || !p.date_to || this.store.view().scope !== '') return null;
    return { scope: 'interaction', date_from: p.date_from, date_to: p.date_to, compare: 'none', noise: 'show' };
  });
  /** The overview has no per-dataset series, so the walk-up share comes from a walk-up-only insight. */
  protected readonly walkups = createLoader(this.walkupQuery, (q) => this.api.insight(q), 'Could not load the walk-up split.');
  protected readonly channelStatus = computed<ChannelStatus>(() =>
    channelStatusOf(this.walkupQuery(), this.walkups.loadedQuery(), this.walkups.data(), this.walkups.error(), this.granularity()),
  );
  protected readonly channel = computed(() => {
    const w = this.walkups.data();
    return this.channelStatus() === 'ready' && w
      ? channelSplit(this.series(), w.series, this.granularity(), this.coverage())
      : null;
  });
  protected readonly channelText = computed(() => {
    const p = this.store.overview()?.period;
    return p ? channelNote(this.coverage(), p.date_from) : '';
  });

  // ---- where ----
  protected readonly compared = computed(() => this.store.overview()?.period.compare !== 'none');
  protected readonly departmentsSub = computed(() =>
    this.compared() ? 'Incidents by caller department, with change against the comparison' : 'Incidents by caller department',
  );
  protected readonly showDepartments = computed(
    () => this.store.view().scope !== 'interaction' && (this.store.overview()?.departments.length ?? 0) > 0,
  );

  // ---- service ----
  protected readonly serviceAgainst = computed(() =>
    this.store.overview()?.period.compare === 'yoy' ? 'the same period last year' : 'the previous period',
  );
  protected readonly serviceSub = computed(() =>
    `Walk-ups helped, incidents resolved within 3 days and survey scores per ${this.unit()}, against ${this.serviceAgainst()}`,
  );

  protected toggleIncomplete(): void {
    const next = !this.hideIncomplete();
    this.hideIncomplete.set(next);
    localStorage.setItem(HIDE_KEY, next ? '1' : '0');
  }

  protected pct(v: number): string {
    return `${fmt1(v)}%`;
  }

  protected plural(n: number, noun: string): string {
    return n === 1 ? noun : `${noun}s`;
  }
}
