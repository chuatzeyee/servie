import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, output, signal, viewChild,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowLeft, lucideRotateCw } from '@ng-icons/lucide';
import { Compare, Insight, Paged, TicketRow } from '../models';
import { fmt1, fmtInt } from '../ui/chart-math';
import { ColumnChartComponent } from '../ui/column-chart.component';
import { DeltaChipComponent } from '../ui/delta-chip.component';
import { DeckBreakdownComponent } from './deck-breakdown.component';
import {
  BreakdownKey,
  DrillHeader,
  DrillTarget,
  RankDim,
  SAMPLE_LIMIT,
  breakdownDims,
  drillTrend,
  sampleDate,
} from './deck-drill-model';

export interface DrillData {
  insight: Insight;
  rows: Paged<TicketRow>;
}

const BREAKDOWN: Record<BreakdownKey, { title: string; dim: RankDim; noun: string }> = {
  topics: { title: 'Topics', dim: 'topic', noun: 'topic' },
  families: { title: 'Topic families', dim: 'family', noun: 'topic family' },
  applications: { title: 'Applications', dim: 'application', noun: 'application' },
  teams: { title: 'Teams', dim: 'team', noun: 'team' },
};
const BREAKDOWN_ROWS = { short: 4, tall: 5 };
/** Below this viewport height the drill tightens so the latest tickets keep a full row. */
const TALL_PX = 900;
const TREND_PX = { min: 120, max: 260 };
const TREND_SHARE = 0.2; // of the viewport height, leaving room for the samples
/** Samples sit two to a row; only whole rows that fit above the footer are shown (a projector cannot scroll). */
const SAMPLES_PER_ROW = 2;

/** Drill-down for one bar: header figures, mini trend, two breakdowns and the latest tickets (callers never shown). */
@Component({
  selector: 'app-deck-drill',
  standalone: true,
  imports: [NgIcon, ColumnChartComponent, DeckBreakdownComponent, DeltaChipComponent],
  providers: [provideIcons({ lucideArrowLeft, lucideRotateCw })],
  host: { '[class.compact]': 'compact()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <button #backButton type="button" class="back" (click)="back.emit()">
      <ng-icon name="lucideArrowLeft" size="18" /> Back to {{ backLabel() }}
    </button>
    <header class="head">
      <p class="kicker"><span class="mark" aria-hidden="true"></span>{{ header().kicker }}@if (header().rankText; as r) {<span class="rank">{{ r }}</span>}</p>
      <h2 id="deck-drill-title">{{ header().title }}</h2>
      <div class="stats">
        <span class="count"><b>{{ countText() }}</b> {{ header().count === 1 ? 'ticket' : 'tickets' }}</span>
        @if (header().share !== null) {<span class="share"><b>{{ shareText() }}</b> of {{ header().shareOf }}</span>}
        @if (compare() !== 'none') {<tk-delta [pct]="header().deltaPct" [abs]="header().delta" size="lg" />}
      </div>
    </header>

    @if (error(); as message) {
      <div class="state" role="alert">
        <p>{{ message }}</p>
        <button type="button" class="btn" (click)="retry.emit()"><ng-icon name="lucideRotateCw" size="16" /> Retry</button>
      </div>
    } @else {
      @if (data(); as d) {
      <div class="grid">
        <section class="panel" aria-labelledby="deck-drill-trend">
          <h3 id="deck-drill-trend">{{ trend().caption }}</h3>
          <tk-column-chart [points]="trend().points" [height]="trendHeight()" [showPrev]="false" [showAverage]="false"
            size="present" [label]="target().label + ', ' + trend().caption" />
        </section>
        @for (b of breakdowns(); track b.key) {
          <section class="panel" [attr.aria-label]="b.title">
            <h3>{{ b.title }}</h3>
            @if (b.rows.length) {
              <app-deck-breakdown [rows]="b.rows" [total]="d.insight.totals.total" [limit]="breakdownRows()" [noun]="b.noun"
                [label]="b.title + ' for ' + target().label" (pick)="drill.emit({ dim: b.dim, label: $event })" />
            } @else {<p class="none">No {{ b.noun }} named</p>}
          </section>
        }
      </div>
      <section class="samples" aria-labelledby="deck-drill-samples">
        <h3 id="deck-drill-samples">Most recent tickets <span class="of">{{ samplesText() }}</span></h3>
        <ol>
          @for (r of d.rows.rows.slice(0, shown()); track r.id) {
            <li>
              <span class="line"><b>{{ r.number }}</b><span>{{ date(r.opened) }}</span><span class="topic">{{ r.topic }}</span><span class="kind">{{ r.kind }}</span></span>
              @if (textOn() && r.description) {<span class="desc">{{ r.description }}</span>}
            </li>
          }
        </ol>
      </section>
      } @else {
        <div class="loading" role="status" aria-label="Loading the breakdown">
          @for (k of [0, 1, 2]; track k) {<div class="skel-panel"><span class="sk sk-h"></span><span class="sk sk-b"></span></div>}
          <div class="skel-rows"><span class="sk"></span><span class="sk"></span></div>
        </div>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: clamp(10px, 2vh, 22px); min-height: 0; height: 100%; overflow: auto; padding-top: 4px; /* room for the Back focus ring */ }
    .back {
      align-self: flex-start; display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 16px 0 12px;
      border: 1px solid var(--line-strong); border-radius: 999px; background: transparent; color: var(--ink-2);
      font: inherit; font-size: 15px; font-weight: 600; cursor: pointer;
      transition: background var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .back:active { transform: scale(0.98); background: var(--raise); transition-duration: 60ms; }
    .back:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; }
    @media (hover: hover) { .back:hover { background: var(--raise); color: var(--ink); } }
    @media (pointer: coarse) { .back { height: 44px; } }
    .head { display: grid; gap: 6px; }
    .kicker { display: flex; align-items: baseline; flex-wrap: wrap; margin: 0; color: var(--ink-2); font-size: clamp(16px, 1.3vw, 22px); font-weight: 600; }
    .mark { align-self: center; width: 10px; height: 10px; margin-right: 12px; border-radius: 2px; background: var(--duty); }
    .rank { margin-left: 14px; color: var(--ink-3); font-weight: 500; font-variant-numeric: tabular-nums; }
    h2 {
      margin: 0; max-width: 40ch; font-size: clamp(32px, 3.2vw, 60px); line-height: 1.1; font-weight: 650;
      letter-spacing: -0.02em; color: var(--ink); overflow-wrap: anywhere; text-wrap: balance;
    }
    .stats { display: flex; align-items: baseline; flex-wrap: wrap; gap: 6px 28px; font-size: clamp(18px, 1.5vw, 26px); color: var(--ink-2); }
    .stats tk-delta { --t-h2: clamp(18px, 1.5vw, 26px); }
    .count b { font-family: var(--font-mono); font-weight: 600; font-size: 1.5em; color: var(--ink); }
    .share b { font-family: var(--font-mono); font-weight: 600; color: var(--ink); }
    .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, 1.15fr); gap: clamp(16px, 2.4vw, 40px); }
    .panel { min-width: 0; }
    h3 { margin: 0 0 var(--s2); color: var(--ink-2); font-size: clamp(15px, 1.1vw, 19px); font-weight: 600; }
    .none { margin: 0; padding: 4px 0; color: var(--ink-3); font-size: 16px; }
    .samples ol { display: grid; grid-template-columns: 1fr 1fr; gap: 4px clamp(16px, 2.4vw, 40px); margin: 0; padding: 0; list-style: none; }
    .samples li { display: grid; align-content: start; gap: 2px; padding: 8px 0; border-top: 1px solid var(--line); min-width: 0; }
    .line { display: flex; gap: 14px; align-items: baseline; min-width: 0; font-size: clamp(15px, 1.1vw, 19px); color: var(--ink-2); }
    .line b { font-family: var(--font-mono); font-weight: 600; color: var(--ink); }
    .line > span:nth-child(2) { font-family: var(--font-mono); white-space: nowrap; }
    .topic {
      flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; color: var(--ink);
      mask-image: linear-gradient(90deg, #000 calc(100% - 24px), transparent);
    }
    .kind { color: var(--ink-3); }
    .desc {
      color: var(--ink-2); font-size: clamp(14px, 1vw, 17px); line-height: 1.35;
      /* two lines at most, the second fading out at its end (a line clamp would draw an ellipsis) */
      display: block; max-height: 2.7em; overflow: hidden; overflow-wrap: anywhere;
      mask: linear-gradient(#000, #000) 0 0 / 100% 1.35em no-repeat,
            linear-gradient(90deg, #000 calc(100% - 48px), transparent) 0 1.35em / 100% 1.35em no-repeat;
    }
    .of { margin-left: 8px; color: var(--ink-3); font-weight: 500; }
    .state { display: flex; align-items: center; gap: 12px; padding: var(--s5) 0; color: var(--ink-2); font-size: 18px; }
    .state p { margin: 0; }
    /* loading: the panels' own shapes, softly sweeping */
    .loading { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) minmax(0, 1.15fr); gap: clamp(16px, 2.4vw, 40px); }
    .skel-panel { display: grid; gap: 12px; align-content: start; }
    .skel-rows { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr; gap: 12px clamp(16px, 2.4vw, 40px); }
    .sk {
      display: block; height: 44px; border-radius: var(--r2);
      background: linear-gradient(90deg, var(--line-soft) 0%, var(--line) 50%, var(--line-soft) 100%) 0 0 / 200% 100%;
    }
    .sk-h { width: 40%; height: 18px; }
    .sk-b { height: clamp(120px, 20vh, 220px); }
    @media (prefers-reduced-motion: no-preference) {
      .sk { animation: shimmer 1.4s linear infinite; }
      :host { animation: drill-in 320ms var(--ease-out) backwards; }
      .grid, .samples { animation: drill-part 360ms var(--ease-out) 80ms backwards; }
    }
    @keyframes drill-in { from { opacity: 0; transform: scale(0.985); } }
    @keyframes drill-part { from { opacity: 0; transform: translateY(8px); } }
    /* phone: one column; the stage scrolls, so the drill grows with its content */
    :host(.compact) { height: auto; min-height: 100%; overflow: visible; gap: 16px; }
    :host(.compact) .grid, :host(.compact) .loading, :host(.compact) .samples ol, :host(.compact) .skel-rows { grid-template-columns: minmax(0, 1fr); }
    :host(.compact) .grid { gap: 24px; }
    @media (max-width: 640px) {
      .kicker { font-size: 15px; }
      .rank { margin-left: 10px; }
      h2 { font-size: clamp(26px, 7.5vw, 32px); }
      .stats { font-size: 16px; gap: 4px 18px; }
      .stats tk-delta { --t-h2: 16px; }
      .line { flex-wrap: wrap; gap: 4px 12px; font-size: 15px; }
      .topic { flex-basis: 100%; order: 3; }
    }
  `,
})
export class DeckDrillComponent {
  readonly target = input.required<DrillTarget>();
  readonly header = input.required<DrillHeader>();
  readonly data = input<DrillData | null>(null);
  readonly error = input<string | null>(null);
  readonly compare = input.required<Compare>();
  readonly textOn = input(false);
  readonly backLabel = input.required<string>();
  readonly viewportHeight = input(1080);
  /** Phone layout: one column, and the drill scrolls with the stage. */
  readonly compact = input(false);
  readonly back = output<void>();
  readonly retry = output<void>();
  readonly drill = output<DrillTarget>();

  protected readonly breakdownRows = computed(() =>
    this.viewportHeight() >= TALL_PX ? BREAKDOWN_ROWS.tall : BREAKDOWN_ROWS.short,
  );
  protected readonly date = sampleDate;
  /** How many samples fit; reset to all and re-measured whenever the content or the screen changes. */
  protected readonly shown = signal(SAMPLE_LIMIT);
  private readonly backButton = viewChild.required<ElementRef<HTMLButtonElement>>('backButton');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);

  constructor() {
    afterNextRender(() => this.backButton().nativeElement.focus());
    effect(
      () => {
        this.data();
        this.textOn();
        this.viewportHeight();
        this.shown.set(SAMPLE_LIMIT);
        afterNextRender(() => this.fitSamples(), { injector: this.injector });
      },
      { allowSignalWrites: true },
    );
  }

  protected readonly countText = computed(() => {
    const n = this.header().count ?? this.data()?.insight.totals.total ?? null;
    return n === null ? '-' : fmtInt(n);
  });
  protected readonly shareText = computed(() => `${fmt1(this.header().share ?? 0)}%`);

  protected readonly trend = computed(() => {
    const d = this.data();
    return d ? drillTrend(d.insight, this.target().dim) : { caption: '', points: [] };
  });
  protected readonly trendHeight = computed(() =>
    this.compact() ? TREND_PX.min + 40 : Math.max(TREND_PX.min, Math.min(TREND_PX.max, Math.round(this.viewportHeight() * TREND_SHARE))),
  );

  protected readonly breakdowns = computed(() => {
    const d = this.data();
    if (!d) return [];
    return breakdownDims(this.target().dim, d.insight).map((key) => ({
      key,
      title: BREAKDOWN[key].title,
      dim: BREAKDOWN[key].dim,
      noun: BREAKDOWN[key].noun,
      rows: d.insight[key],
    }));
  });

  protected readonly samplesText = computed(() => {
    const d = this.data();
    if (!d) return '';
    return `${fmtInt(Math.min(this.shown(), d.rows.rows.length))} of ${fmtInt(d.rows.total)}`;
  });

  /** Keep the whole rows of samples that end inside the drill view; always at least one row. */
  private fitSamples(): void {
    if (this.compact()) return; // phones scroll, so every sample stays
    const bottom = this.host.getBoundingClientRect().bottom;
    const items = Array.from(this.host.querySelectorAll<HTMLElement>('.samples li'));
    const fits = items.filter((li) => li.getBoundingClientRect().bottom <= bottom + 1).length;
    if (fits < items.length) this.shown.set(Math.max(SAMPLES_PER_ROW, fits - (fits % SAMPLES_PER_ROW)));
  }
}
