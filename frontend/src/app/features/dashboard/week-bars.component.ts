import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { Normal, SparkPoint } from '../tickets/models';
import { formatDay } from '../tickets/state/period';
import { fmtInt, niceMax } from '../tickets/ui/chart-math';
import { weekSpan } from './editorial-model';
import { weekName } from './pulse-model';

interface WeekCol {
  key: string;
  /** Bar height as a percentage of the plot. */
  h: number;
  current: boolean;
  above: boolean;
  total: number;
  name: string;
  aria: string;
}

/**
 * The last eight weeks as quiet columns over the usual-range band, the shown week in orange. No axis, legend or
 * value label: the sentence beside it carries the figure and the caption under it explains the band.
 * Each column is a button that opens its week in the Brief; hover or focus shows the week's total.
 * The plot is var(--plot-h) tall (152px unless the parent sets it); the two labels sit under it.
 * The bars grow and the band fades in only when `animate` is on (a first visit); otherwise they are drawn settled.
 */
@Component({
  selector: 'app-week-bars',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.calm]': '!animate()' },
  template: `
    <div class="plot">
      @if (band(); as b) {<span class="band" aria-hidden="true" [style.bottom.%]="b.bottom" [style.height.%]="b.height"></span>}
      <div class="cols" role="group" [attr.aria-label]="label()">
        @for (c of cols(); track c.key; let i = $index, n = $count) {
          <button type="button" class="col" [class.cur]="c.current" [class.lead]="i < 2" [class.tail]="i >= n - 2"
            [style.--i]="i" [attr.aria-label]="c.aria" (click)="pick.emit(c.key)">
            <span class="bar" [style.height.%]="c.h"></span>
            <span class="tip" aria-hidden="true" [style.bottom]="'calc(' + c.h + '% + 10px)'">
              <span class="tip-n"><b>{{ fmt(c.total) }}</b> tickets</span>
              <span>{{ c.name }}</span>
              @if (c.above) {<span class="warn">Above the usual range</span>}
            </span>
          </button>
        }
      </div>
    </div>
    <p class="xl" aria-hidden="true"><span>{{ firstLabel() }}</span><span>{{ currentLabel() }}</span></p>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    p { margin: 0; }
    .plot { position: relative; height: var(--plot-h, 152px); border-bottom: 1px solid var(--line); }
    .band {
      position: absolute; left: 0; right: 0; pointer-events: none;
      background: var(--line-soft); box-shadow: inset 0 1px 0 var(--line-soft), inset 0 -1px 0 var(--line-soft);
    }
    .cols { position: absolute; inset: 0; display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); }
    .col {
      position: relative; display: flex; align-items: flex-end; justify-content: center; height: 100%; min-width: 0;
      padding: 0; border: 0; background: none; cursor: pointer; outline: none;
    }
    .bar {
      display: block; width: min(20px, 56%); border-radius: 3px 3px 0 0; background: var(--ink-4); opacity: 0.75;
      transform-origin: bottom;
      transition: opacity var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out);
    }
    .col.cur .bar { background: var(--c-single); opacity: 1; }
    .col:focus-visible .bar { outline: 2px solid var(--ring); outline-offset: 2px; }
    .tip {
      position: absolute; z-index: 5; left: 50%; transform: translateX(-50%); pointer-events: none;
      display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; white-space: nowrap; text-align: left;
      background: var(--raise); border: 1px solid var(--line-strong); border-radius: var(--r1);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); color: var(--ink-3); font-size: var(--t-small); line-height: 1.45;
      opacity: 0; transition: opacity var(--dur-2) var(--ease-out);
    }
    .tip-n { color: var(--ink-2); }
    .tip b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; font-variant-numeric: tabular-nums; }
    .tip .warn { color: var(--warn); }
    .lead .tip { left: 0; transform: none; }
    .tail .tip { left: auto; right: 0; transform: none; }
    .col:focus-visible .tip { opacity: 1; transition-delay: 0ms; }
    .xl {
      display: flex; justify-content: space-between; gap: var(--s2); margin-top: var(--s1);
      color: var(--ink-3); font-size: var(--t-small); line-height: 1.45;
    }
    @media (hover: hover) {
      .col:hover .tip { opacity: 1; transition-delay: 300ms; }
      .col:hover .bar { opacity: 0.95; }
      .col.cur:hover .bar { background: var(--duty-hover); }
    }
    @media (prefers-reduced-motion: no-preference) {
      :host(:not(.calm)) .bar { animation: grow var(--dur-3) var(--ease-out) backwards; animation-delay: calc(240ms + var(--i, 0) * 30ms); }
      :host(:not(.calm)) .band { animation: fade var(--dur-2) var(--ease-out) 200ms backwards; }
    }
    @keyframes grow { from { transform: scaleY(0); } }
    @keyframes fade { from { opacity: 0; } }
  `,
})
export class WeekBarsComponent {
  readonly spark = input.required<SparkPoint[]>();
  readonly normal = input<Normal | null>(null);
  /** Monday of the week Home shows. */
  readonly current = input.required<string>();
  /** Label under the shown week: 'Last week', or its name when an older week is shown. */
  readonly currentLabel = input('Last week');
  readonly animate = input(true);
  readonly pick = output<string>();

  protected readonly fmt = fmtInt;
  protected readonly label = computed(() => `Tickets per week, last ${this.spark().length} weeks. Select a week to open it in the Brief.`);
  protected readonly firstLabel = computed(() => {
    const first = this.spark()[0]?.key;
    return first ? formatDay(first, false) : '';
  });

  private readonly max = computed(() => niceMax(Math.max(...this.spark().map((s) => s.total), this.normal()?.p90 ?? 0, 1)));
  private pct(v: number): number {
    return Math.round((Math.max(0, v) / this.max()) * 1000) / 10;
  }

  protected readonly band = computed(() => {
    const n = this.normal();
    return n ? { bottom: this.pct(n.p10), height: Math.max(0.5, this.pct(n.p90 - n.p10)) } : null;
  });

  protected readonly cols = computed<WeekCol[]>(() => {
    const p90 = this.normal()?.p90 ?? Infinity;
    return this.spark().map((p) => {
      const name = `${weekName(p.key)}, ${weekSpan(p.key)}`;
      const above = p.total > p90;
      return {
        key: p.key, h: this.pct(p.total), current: p.key === this.current(), above, total: p.total, name,
        aria: `${name}: ${fmtInt(p.total)} tickets${above ? ', above the usual range' : ''}. Open in Brief`,
      };
    });
  });
}
