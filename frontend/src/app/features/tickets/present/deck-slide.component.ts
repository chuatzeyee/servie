import { ChangeDetectionStrategy, Component, computed, inject, input, model, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEye, lucideTriangleAlert } from '@ng-icons/lucide';
import { OrgProfileService } from '../../../core/org-profile.service';
import { Compare, Insight, Noise, RankRow, Scope, SeriesPoint } from '../models';
import { PresetKey } from '../state/period';
import { BarListComponent } from '../ui/bar-list.component';
import { ChartSize, fmtInt } from '../ui/chart-math';
import { ColumnChartComponent } from '../ui/column-chart.component';
import { HeatmapComponent } from '../ui/heatmap.component';
import { SegmentOption, SegmentedComponent } from '../ui/segmented.component';
import { DeckActionsComponent } from './deck-actions.component';
import { DeckFindingsComponent } from './deck-findings.component';
import { DeckHeadlineComponent } from './deck-headline.component';
import { DeckResolutionComponent } from './deck-resolution.component';
import { DeckWeekdaysComponent } from './deck-weekdays.component';
import { DrillTarget, RankDim, bucketTarget } from './deck-drill-model';
import {
  SlideDef, TopicMode, dataThroughText, partialNote, partialPeriodText, scopeLabel, slideHeadline, teamView, titleLines,
} from './deck-model';

/** Vertical space the slide frame, kicker, headline and footer take before the slide body (px). */
const FRAME_PX = 330;
const BAR_ROW_PX = 58;
const BAR_ROWS = { min: 4, max: 10 };
const CHART_PX = { min: 220, max: 600 };
/** Phones scroll the slide, so lists show their full length and the chart takes a share of the screen. */
const PHONE_ROWS = 10;
const PHONE_CHART = { min: 200, max: 320, share: 0.42 };
/** The weekday totals under the heatmap (they carry the When headline) need at least a 720p screen. */
const WEEKDAY_MIN_PX = 700;

const TOPIC_OPTIONS: SegmentOption[] = [
  { value: 'topics', label: 'Topics' },
  { value: 'families', label: 'Families' },
];

/** One slide: kicker, a headline that states the takeaway, and the slide's chart. Bars emit drill targets. */
@Component({
  selector: 'app-deck-slide',
  standalone: true,
  imports: [
    NgIcon, BarListComponent, ColumnChartComponent, HeatmapComponent, SegmentedComponent, DeckActionsComponent,
    DeckFindingsComponent, DeckHeadlineComponent, DeckResolutionComponent, DeckWeekdaysComponent,
  ],
  providers: [provideIcons({ lucideEye, lucideTriangleAlert })],
  host: { '[class.compact]': 'compact()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (slide().id === 'title') {
      <div class="title-slide">
        <p class="eyebrow"><span class="mark" aria-hidden="true"></span>{{ org.profile().short_name }} Ticket Analyser</p>
        <h1>
          <span class="t1" [class.long]="title().long">{{ title().main }}</span>
          @if (title().sub) {<span class="t2">{{ title().sub }}</span>}
        </h1>
        <p class="scope">{{ scopeText() }}</p>
        @if (insight(); as i) {
          <p class="through">{{ stamp() }}</p>
          @if (partialText(); as text) {
            <p class="warn-note"><ng-icon name="lucideTriangleAlert" size="22" aria-hidden="true" />{{ text }}</p>
          }
        } @else {
          <p class="through" role="status">Loading the numbers...</p>
        }
      </div>
    } @else {
      @if (insight(); as i) {
      <header class="head">
        <div class="kicker-row">
          <p class="kicker"><span class="mark" aria-hidden="true"></span>{{ slide().title }}</p>
          @if (slide().id === 'topics' && i.families.length) {
            <tk-segmented [options]="topicOptions" [value]="topicMode()" label="Group topics" (change)="setMode($event)" />
          }
        </div>
        <h2 [class.visually-hidden]="slide().id === 'headline' && i.totals.total > 0">{{ headline() }}</h2>
      </header>
      <div class="body">
        @switch (slide().id) {
          @case ('headline') {
            <app-deck-headline [insight]="i" [scope]="scope()" [canJump]="canJump()" [comparisonNote]="comparisonNote()" (jumpLatest)="jumpLatest.emit()" />
          }
          @case ('changes') {<app-deck-findings [findings]="i.findings" (drill)="drill.emit($event)" />}
          @case ('volume') {
            <tk-column-chart [points]="i.series" [height]="chartHeight()" [showPrev]="compare() !== 'none'" [size]="size()"
              [label]="'Tickets by ' + i.period.granularity" (pick)="pickBucket($event)" />
            @if (partial(); as note) {<p class="note">{{ note }}, {{ stamp() }}</p>}
          }
          @case ('topics') {
            <tk-bar-list [rows]="topicRows()" [limit]="barLimit()" [total]="i.totals.total" [numbered]="true"
              [showDelta]="compare() !== 'none'" [size]="size()" [label]="topicMode() === 'topics' ? 'Top topics' : 'Topic families'"
              (pick)="pickRank(topicMode() === 'topics' ? 'topic' : 'family', $event)" />
            @if (noiseNote(); as note) {
              <p class="note">{{ note }}
                <button type="button" class="chip" title="Include alerts and unclassified (N)" (click)="includeNoise.emit()">
                  <ng-icon name="lucideEye" size="16" aria-hidden="true" />Include alerts</button>
              </p>
            }
          }
          @case ('apps') {
            <tk-bar-list [rows]="i.applications" [limit]="barLimit()" [numbered]="true" [showDelta]="compare() !== 'none'"
              [size]="size()" label="Top applications" (pick)="pickRank('application', $event)" />
            <p class="note">Applications are matched from ticket descriptions, so not every ticket names one.</p>
          }
          @case ('when') {
            <div class="when">
              <tk-heatmap [heatmap]="i.heatmap" [size]="size()" />
              @if (compact() || viewportHeight() >= weekdayMinPx) {<app-deck-weekdays [heatmap]="i.heatmap" />}
            </div>
          }
          @case ('resolution') {
            @if (i.resolution; as r) {<app-deck-resolution [resolution]="r" />}
          }
          @case ('teams') {
            <tk-bar-list [rows]="teams().rows" [limit]="barLimit()" [total]="teams().assigned" [numbered]="true"
              [showDelta]="compare() !== 'none'" goodWhen="neutral" [size]="size()" label="Assigned tickets by team" (pick)="pickRank('team', $event)" />
            @if (teams().unassigned > 0) {
              <p class="note">{{ fmt(teams().unassigned) }} {{ teams().unassigned === 1 ? 'ticket has' : 'tickets have' }} no assignment group (walk-ups are not assigned), so shares are of the {{ fmt(teams().assigned) }} assigned.</p>
            }
          }
          @case ('takeaways') {<app-deck-actions [actions]="actions()" />}
        }
      </div>
      }
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; min-height: 0; height: 100%; }
    .mark { display: inline-block; width: 10px; height: 10px; margin-right: 12px; border-radius: 2px; background: var(--duty); }
    .title-slide { margin: auto 0; display: grid; gap: clamp(10px, 2vh, 22px); max-width: 1400px; }
    .eyebrow, .kicker {
      display: flex; align-items: center; margin: 0; color: var(--ink-2);
      font-size: clamp(16px, 1.3vw, 24px); font-weight: 600; letter-spacing: 0.01em;
    }
    h1 { display: grid; gap: clamp(4px, 1vh, 12px); margin: clamp(8px, 2vh, 24px) 0 0; font-weight: 700; }
    .t1 { font-size: clamp(72px, 9.5vw, 184px); line-height: 0.95; letter-spacing: -0.035em; color: var(--ink); }
    .t1.long { font-size: clamp(48px, 5.6vw, 112px); line-height: 1.05; letter-spacing: -0.03em; }
    .t2 { font-size: clamp(32px, 3.6vw, 68px); line-height: 1.1; letter-spacing: -0.015em; color: var(--ink-2); font-weight: 600; }
    .scope { margin: clamp(8px, 2vh, 24px) 0 0; font-size: clamp(20px, 1.8vw, 32px); color: var(--ink); }
    .through { margin: 0; font-family: var(--font-mono); font-size: clamp(15px, 1.1vw, 20px); color: var(--ink-3); }
    .warn-note {
      display: inline-flex; align-items: center; gap: 12px; justify-self: start; margin: var(--s2) 0 0;
      padding: 10px 18px; border-radius: var(--r2); font-size: clamp(16px, 1.25vw, 22px);
      color: var(--ink); background: color-mix(in oklab, var(--warn) 14%, transparent);
    }
    .warn-note ng-icon { color: var(--warn); flex: none; }
    .head { display: grid; gap: clamp(8px, 1.6vh, 18px); margin-bottom: clamp(20px, 4vh, 48px); }
    .kicker-row { display: flex; align-items: center; justify-content: space-between; gap: var(--s4); min-height: 40px; }
    h2 {
      margin: 0; max-width: 34ch; font-size: clamp(32px, 3.3vw, 64px); line-height: 1.12;
      font-weight: 650; letter-spacing: -0.02em; color: var(--ink); text-wrap: balance;
    }
    .body { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: var(--s3); }
    .when { display: grid; gap: clamp(24px, 4vh, 48px); }
    /* figures sit under the kicker rather than floating mid-slide */
    app-deck-headline, app-deck-resolution, .when { margin-block: clamp(0px, 5vh, 56px) auto; padding-bottom: 4vh; }
    .note { margin: 0; color: var(--ink-3); font-size: clamp(16px, 1.2vw, 22px); line-height: 1.4; }
    .chip {
      display: inline-flex; align-items: center; gap: 6px; height: var(--ctl-h); margin-left: 10px; padding: 0 14px;
      border: 1px solid var(--line-strong); border-radius: 999px; background: transparent; color: var(--ink);
      font: inherit; font-size: 15px; font-weight: 600; cursor: pointer; vertical-align: middle;
      transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .chip:active { transform: scale(0.98); background: var(--raise); transition-duration: 60ms; }
    .chip:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; }
    @media (hover: hover) { .chip:hover { background: var(--raise); } }
    tk-segmented { flex: none; }
    /* a slide arrives from the side it was asked for (--dir: 1 forward, -1 back), then its parts settle in order */
    @media (prefers-reduced-motion: no-preference) {
      :host { animation: slide-in 320ms cubic-bezier(0.2, 0.7, 0.3, 1) backwards; }
      h2, .title-slide h1 { animation: part-in 300ms var(--ease-out) 60ms both; }
      .body, .title-slide .scope, .title-slide .through { animation: part-in 300ms var(--ease-out) 120ms both; }
    }
    @keyframes slide-in { from { opacity: 0; transform: translateX(calc(var(--dir, 1) * 48px)); } }
    @keyframes part-in { from { opacity: 0; transform: translateY(8px); } }
    /* phone: the slide scrolls instead of shrinking, so it grows with its content */
    :host(.compact) { height: auto; min-height: 100%; }
    :host(.compact) .body { flex: none; }
    :host(.compact) tk-bar-list { --t-small: 15px; }
    @media (max-width: 640px) {
      .title-slide { margin: auto 0; gap: 10px; }
      .t1 { font-size: clamp(56px, 17vw, 80px); }
      .t1.long { font-size: clamp(34px, 10vw, 48px); }
      .t2 { font-size: 24px; }
      .scope { font-size: 19px; }
      .through { font-size: 14px; line-height: 1.5; }
      .warn-note { font-size: 15px; padding: 10px 14px; }
      .kicker { font-size: 15px; }
      .kicker-row { min-height: 0; flex-wrap: wrap; gap: 10px; }
      .head { margin-bottom: 20px; }
      h2 { font-size: clamp(24px, 7vw, 30px); line-height: 1.18; }
      .note { font-size: 15px; }
      .note .chip { margin: 10px 0 0; display: flex; width: fit-content; }
    }
    @media (max-height: 500px) and (min-width: 641px) {
      .t1 { font-size: clamp(48px, 18vh, 88px); }
      .t2 { font-size: 24px; }
      .scope { font-size: 18px; }
      .head { margin-bottom: 16px; }
      h2 { font-size: 26px; }
    }
    @media (pointer: coarse) { .chip { height: 44px; } }
  `,
})
export class DeckSlideComponent {
  protected readonly org = inject(OrgProfileService);
  readonly slide = input.required<SlideDef>();
  readonly insight = input.required<Insight | null>();
  readonly scope = input.required<Scope>();
  readonly compare = input.required<Compare>();
  readonly noise = input.required<Noise>();
  readonly noiseCount = input<number | null>(null);
  /** Period label to show before the insight arrives. */
  readonly periodLabel = input.required<string>();
  /** The preset the dates match, used to name a long range on the title slide. */
  readonly preset = input<PresetKey>('custom');
  readonly fyMonth = input.required<number>();
  readonly viewportHeight = input(1080);
  readonly canJump = input(false);
  readonly comparisonNote = input('');
  /** Recommended actions from an AI summary generated for this period, for the Takeaways slide. */
  readonly actions = input<string[]>([]);
  /** Phone layout: compact charts, full-length lists, and the slide scrolls. */
  readonly compact = input(false);
  readonly drill = output<DrillTarget>();
  readonly jumpLatest = output<void>();
  readonly includeNoise = output<void>();

  protected readonly topicOptions = TOPIC_OPTIONS;
  protected readonly fmt = fmtInt;
  protected readonly size = computed<ChartSize>(() => (this.compact() ? 'compact' : 'present'));
  protected readonly teams = computed(() => {
    const i = this.insight();
    return i ? teamView(i) : { rows: [], assigned: 0, unassigned: 0 };
  });
  protected readonly weekdayMinPx = WEEKDAY_MIN_PX;
  /** Topics/Families grouping. Two-way bound so the deck keeps it while a drill replaces the slide. */
  readonly topicMode = model<TopicMode>('topics');

  protected readonly title = computed(() => titleLines(this.insight()?.period.label ?? this.periodLabel(), this.preset(), this.fyMonth()));
  protected readonly scopeText = computed(() => scopeLabel(this.scope()));
  protected readonly stamp = computed(() => {
    const i = this.insight();
    return i ? dataThroughText(i.period, this.scope()) : '';
  });
  protected readonly partialText = computed(() => {
    const i = this.insight();
    return i ? partialPeriodText(i) : null;
  });

  protected readonly headline = computed(() => {
    const i = this.insight();
    return i ? slideHeadline(this.slide().id, i, this.topicMode(), this.actions().length) : '';
  });

  protected readonly topicRows = computed<RankRow[]>(() => {
    const i = this.insight();
    if (!i) return [];
    return this.topicMode() === 'topics' ? i.topics : i.families;
  });

  protected readonly barLimit = computed(() => {
    if (this.compact()) return PHONE_ROWS;
    const rows = Math.floor((this.viewportHeight() - FRAME_PX) / BAR_ROW_PX);
    return Math.max(BAR_ROWS.min, Math.min(BAR_ROWS.max, rows));
  });

  protected readonly chartHeight = computed(() => {
    const h = this.viewportHeight();
    if (this.compact()) return Math.round(Math.max(PHONE_CHART.min, Math.min(PHONE_CHART.max, h * PHONE_CHART.share)));
    return Math.max(CHART_PX.min, Math.min(CHART_PX.max, h - FRAME_PX - 20));
  });

  protected readonly partial = computed(() => {
    const i = this.insight();
    return i ? partialNote(i) : null;
  });

  protected readonly noiseNote = computed(() => {
    const n = this.noiseCount();
    if (this.noise() !== 'hide' || !n) return null;
    return `${fmtInt(n)} alert and unclassified ${n === 1 ? 'ticket is' : 'tickets are'} left out of this ranking.`;
  });

  protected setMode(value: string): void {
    this.topicMode.set(value === 'families' ? 'families' : 'topics');
  }

  protected pickRank(dim: RankDim, label: string): void {
    this.drill.emit({ dim, label });
  }

  protected pickBucket(point: SeriesPoint): void {
    const i = this.insight();
    if (i) this.drill.emit(bucketTarget(point, i.period));
  }
}
