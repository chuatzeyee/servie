import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronRight } from '@ng-icons/lucide';
import { CountUpDirective, CountUpFormat } from '../../../core/count-up.directive';
import { outputFromObservable } from '@angular/core/rxjs-interop';
import { Subject } from 'rxjs';
import { Accent, ChartSize, SERIES_COLOR, fmt1, fmtInt } from './chart-math';
import { DeltaChipComponent, GoodWhen, deltaAria } from './delta-chip.component';
import { SparklineComponent } from './sparkline.component';

export type KpiFormat = 'int' | 'hours' | 'pct';

/**
 * Stat tile: label, big value (counts up to each new figure), delta vs comparison, 8-week sparkline and an
 * optional hint. Becomes a button with a hover lift and a chevron when (pick) is bound.
 */
@Component({
  selector: 'tk-kpi-tile',
  standalone: true,
  imports: [NgTemplateOutlet, NgIcon, CountUpDirective, DeltaChipComponent, SparklineComponent],
  providers: [provideIcons({ lucideChevronRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.hero]': 'hero()' },
  template: `
    <ng-template #body>
      <span class="label">
        @if (accentColor(); as c) {<span class="swatch" [style.background]="c"></span>}
        {{ label() }}
        @if (interactive) {<ng-icon class="go" name="lucideChevronRight" size="15" aria-hidden="true" />}
      </span>
      <span class="value">
        @if (numeric() !== null) {
          <span aria-hidden="true" [appCountUp]="numeric()" [countUpFormat]="countFormat()"></span>@if (unit()) {<span class="unit" aria-hidden="true">{{ unit() }}</span>}
          <span class="final">{{ display() }}</span>
        } @else {
          {{ display() }}
        }
      </span>
      <span class="meta">
        @if (showDelta()) {
          <tk-delta [pct]="deltaPct()" [abs]="deltaAbs()" [goodWhen]="goodWhen()" [size]="size() === 'present' ? 'lg' : 'sm'" />
        }
        @if (spark().length > 1) {
          @if (size() === 'present') {
            <tk-sparkline [values]="spark()" [label]="sparkLabel()" [width]="200" [height]="48" [color]="sparkColor()" />
          } @else {
            <tk-sparkline class="spark" [fluid]="true" [values]="spark()" [label]="sparkLabel()" [height]="hero() || sparkWidth() > 120 ? 40 : 28"
              [color]="sparkColor()" [style.max-width.px]="hero() || sparkWidth() > 120 ? 360 : 160" />
          }
        }
      </span>
      @if (hint()) {<span class="hint">{{ hint() }}</span>}
    </ng-template>

    @if (interactive) {
      <button type="button" class="tile" [class.present]="size() === 'present'" [attr.aria-label]="ariaName()"
        (click)="picks.next()">
        <ng-container *ngTemplateOutlet="body" />
      </button>
    } @else {
      <div class="tile" [class.present]="size() === 'present'">
        <ng-container *ngTemplateOutlet="body" />
      </div>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; container-type: inline-size; }
    .tile {
      display: flex; flex-direction: column; gap: var(--s1); width: 100%; height: 100%;
      padding: var(--ta-pad); text-align: left; color: var(--ink); font: inherit;
      background: var(--card); border: 1px solid var(--line); border-radius: var(--r3);
      box-shadow: var(--neu-raised);
    }
    button.tile {
      cursor: pointer;
      transition: border-color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out), transform var(--dur-2) var(--ease-out), box-shadow var(--dur-2) var(--ease-out);
    }
    button.tile:active { transform: none; background: var(--raise); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    button.tile:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; }
    .label {
      display: flex; align-items: center; gap: 8px; color: var(--ink-3);
      font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
    }
    .go { margin-left: auto; color: var(--ink-4); transition: transform var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out); }
    .swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; }
    .value {
      margin-top: 2px; font-family: var(--font-figure); font-size: var(--t-kpi, 40px); font-weight: var(--w-figure); line-height: 1.1;
      letter-spacing: -0.03em; font-variant-numeric: tabular-nums; white-space: nowrap;
    }
    .unit { margin-left: 0.15em; font-size: 0.6em; letter-spacing: 0; color: var(--ink-2); }
    .final { position: absolute; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    :host(.hero) .value { font-size: 56px; }
    .meta { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); min-height: 28px; }
    .meta tk-delta { flex: none; }
    .spark { flex: 1 1 auto; min-width: 72px; margin-left: auto; }
    .hint { margin-top: auto; color: var(--ink-3); font-size: var(--t-small, 13px); }
    .present { gap: 12px; padding: var(--s5); }
    .present .label { font-size: 16px; }
    .present .value { font-size: 72px; }
    .present .hint { font-size: 18px; }
    @media (hover: hover) {
      button.tile:hover { border-color: var(--line-strong); background: var(--raise); transform: translateY(-2px); box-shadow: var(--neu-raised-hover); }
      button.tile:hover .go { color: var(--ink-2); transform: translateX(2px); }
      button.tile:active { transform: none; box-shadow: var(--neu-pressed); }
    }
    @media (pointer: coarse) { button.tile { min-height: 44px; } }
    @media (prefers-reduced-motion: reduce) { button.tile:hover { transform: none; } }
    /* narrow tiles (two per row on a phone): tighter padding, smaller figure, delta under the value */
    @container (max-width: 260px) {
      .tile:not(.present) { padding: 14px; gap: 4px; }
      .tile:not(.present) .value { font-size: 28px; }
      .tile:not(.present) .meta { flex-direction: column; align-items: flex-start; gap: 6px; min-height: 0; }
      .tile:not(.present) .spark { display: none; }
      .tile:not(.present) .label { letter-spacing: 0.05em; }
    }
    @container (max-width: 440px) {
      :host(.hero) .tile:not(.present) { padding: 16px; }
      :host(.hero) .tile:not(.present) .value { font-size: 40px; }
      :host(.hero) .spark { min-width: 96px; }
    }
  `,
})
export class KpiTileComponent {
  readonly label = input.required<string>();
  readonly value = input.required<number | null>();
  readonly format = input<KpiFormat>('int');
  readonly deltaPct = input<number | null>(null);
  readonly deltaAbs = input<number | null>(null);
  readonly goodWhen = input<GoodWhen>('down');
  /** False for a figure that is never compared (e.g. median resolve), so no lone placeholder shows. */
  readonly showDelta = input(true);
  readonly spark = input<number[]>([]);
  /** Sparkline width in compact size; the wide hero tile passes a longer one so the trend reads. */
  readonly sparkWidth = input(96);
  readonly hint = input('');
  readonly accent = input<Accent | null>(null);
  readonly size = input<ChartSize>('compact');
  /** The lead tile of a row: larger figure and a wide sparkline. */
  readonly hero = input(false);

  protected readonly picks = new Subject<void>();
  /** Emits when the tile is activated; the tile renders as a button only when this is bound. */
  readonly pick = outputFromObservable(this.picks);

  /** Listeners are attached before the first render, so this is stable for the tile's lifetime. */
  protected get interactive(): boolean {
    return this.picks.observed;
  }

  protected readonly accentColor = computed(() => {
    const accent = this.accent();
    return accent ? SERIES_COLOR[accent] : null;
  });

  /**
   * Explicit name for the tile button. Chrome leaves role="table" content out of a button's
   * name-from-content, so the sparkline's hidden table would never be heard here; the button
   * speaks the value, delta, every trend value and the hint itself.
   */
  protected readonly ariaName = computed(() => {
    const spark = this.spark();
    const trend = spark.length > 1
      ? `, last ${spark.length} weeks: ${spark.map(fmtInt).join(', ')} (latest)`
      : '';
    const hint = this.hint() ? `. ${this.hint()}` : '';
    const delta = this.showDelta() ? `, ${deltaAria(this.deltaPct(), this.deltaAbs())}` : '';
    return `${this.label()}: ${this.display()}${delta}${trend}${hint}`;
  });

  /** The figure the count-up tweens to; null shows the plain 'n/a'. */
  protected readonly numeric = computed(() => {
    const value = this.value();
    return value === null || !Number.isFinite(value) ? null : value;
  });
  protected readonly countFormat = computed<CountUpFormat>(() =>
    this.format() === 'int' ? 'int' : this.format() === 'pct' ? 'pct1' : 'dec1',
  );
  protected readonly unit = computed(() => (this.format() === 'hours' ? 'h' : ''));
  protected readonly sparkLabel = computed(() => `${this.label()}, last ${this.spark().length} weeks`);
  protected readonly sparkColor = computed(() => this.accentColor() ?? 'var(--duty)');

  protected readonly display = computed(() => {
    const value = this.value();
    if (value === null || !Number.isFinite(value)) return 'n/a';
    switch (this.format()) {
      case 'hours':
        return `${fmt1(value)} h`;
      case 'pct':
        return `${fmt1(value)}%`;
      default:
        return fmtInt(value);
    }
  });
}
