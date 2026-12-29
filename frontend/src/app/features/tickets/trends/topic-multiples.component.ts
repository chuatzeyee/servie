import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideMoveRight, lucideTrendingDown, lucideTrendingUp } from '@ng-icons/lucide';
import { fmtInt, hostWidth } from '../ui/chart-math';
import { SparklineComponent } from '../ui/sparkline.component';
import { Trend, TopicTrend } from './trends-model';

interface Tile {
  trend: TopicTrend;
  badge: string;
  aria: string;
  /** "Last month +62%" when the final bucket moves sharply against the one before ('' otherwise). */
  last: string;
}

const ICON: Record<Trend, string> = { rising: 'lucideTrendingUp', falling: 'lucideTrendingDown', steady: 'lucideMoveRight' };
const GAP = 12;
const TILE_PAD = 17; // horizontal padding + border inside a tile, each side
const SPARK_H = 48;
/** List rows instead of tiles below this width (phones): name and total, a small sparkline, the badge. */
const ROWS_MAX = 480;
const ROW_SPARK = { w: 96, h: 24 };
const MINUS = '-';
/** A final bucket moving more than this against the one before (from at least LAST_MIN tickets) gets a note. */
const LAST_JUMP = 0.5;
const LAST_MIN = 5;
const BADGE_BASIS = 'Last third of the period against the first third';

function badgeText(t: TopicTrend): string {
  const { trend, pct } = t.badge;
  if (trend === 'steady') return 'Steady';
  if (pct === null) return trend === 'rising' ? 'Rising' : 'Falling';
  // one precision rule for every badge: whole percentages (+143%, -72%, +63%)
  return `${pct > 0 ? '+' : MINUS}${fmtInt(Math.abs(pct))}%`;
}

function lastMove(values: number[], unit: string): string {
  const [prev, last] = values.slice(-2);
  if (values.length < 2 || prev < LAST_MIN) return '';
  const change = (last - prev) / prev;
  if (Math.abs(change) <= LAST_JUMP) return '';
  return `Last ${unit} ${change > 0 ? '+' : MINUS}${fmtInt(Math.abs(change) * 100)}%`;
}

function describe(t: TopicTrend): string {
  const { trend, pct } = t.badge;
  const move = trend === 'steady' ? 'steady' : `${trend}${pct === null ? '' : ` ${fmtInt(Math.abs(pct))} percent`}`;
  return `${t.label}: ${fmtInt(t.total)} tickets, ${move} over the period. Explore this topic.`;
}

/** Top topics as small multiples: one sparkline per topic, trend badge, click to explore the topic. */
@Component({
  selector: 'app-trends-topic-multiples',
  standalone: true,
  imports: [NgIcon, SparklineComponent],
  providers: [provideIcons({ lucideMoveRight, lucideTrendingDown, lucideTrendingUp })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol class="grid" [class.rows]="rows()" [style.grid-template-columns]="'repeat(' + cols() + ', minmax(0, 1fr))'" aria-label="Topic trends">
      @for (t of tiles(); track t.trend.label) {
        <li>
          <button type="button" class="tile" [attr.aria-label]="t.aria" (click)="pick.emit(t.trend.label)">
            <span class="head">
              <span class="name" [title]="t.trend.label">{{ t.trend.label }}</span>
              <span [class]="'badge ' + t.trend.badge.trend" [title]="basis">
                <ng-icon [name]="icon[t.trend.badge.trend]" size="14" aria-hidden="true" />{{ t.badge }}
              </span>
            </span>
            <tk-sparkline [values]="t.trend.values" [width]="sparkW()" [height]="sparkH()" color="var(--duty)" aria-hidden="true" />
            <span class="total"><b>{{ fmt(t.trend.total) }}</b> tickets@if (t.last) {<span class="last">{{ t.last }}</span>}</span>
          </button>
        </li>
      }
    </ol>
    <div class="sr-only">
      <table>
        <caption>Tickets per {{ unit() }} for the top topics, complete periods only</caption>
        <thead><tr><th scope="col">Topic</th>@for (l of labels(); track $index) {<th scope="col">{{ l }}</th>}<th scope="col">Total</th></tr></thead>
        <tbody>
          @for (t of topics(); track t.label) {
            <tr><th scope="row">{{ t.label }}</th>@for (v of t.values; track $index) {<td>{{ v }}</td>}<td>{{ t.total }}</td></tr>
          }
        </tbody>
      </table>
    </div>
  `,
  styles: `
    :host { position: relative; display: block; min-width: 0; }
    .grid { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
    li { min-width: 0; }
    .tile {
      display: flex; flex-direction: column; gap: var(--s2); width: 100%; height: 100%; padding: 16px;
      border: 1px solid var(--line); border-radius: var(--r2); background: transparent; color: var(--ink);
      text-align: left; font: inherit; cursor: pointer; box-shadow: var(--neu-key);
      transition: background var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    @media (hover: hover) { .tile:hover { background: var(--raise); border-color: var(--line-strong); transform: translateY(-1px); } }
    .tile:active { background: var(--raise); box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
    .tile:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .head { display: flex; align-items: flex-start; justify-content: space-between; gap: var(--s2); min-height: 2.6em; }
    .name { min-width: 0; font-size: var(--t-small); font-weight: 500; line-height: 1.3; overflow-wrap: break-word; }
    .badge {
      flex: none; display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 999px;
      font-family: var(--font-mono); font-size: 12px; font-weight: 500; white-space: nowrap;
    }
    .badge.rising { background: var(--amber-tint); color: var(--warn); }
    .badge.falling { background: var(--green-tint); color: var(--ok); }
    .badge.steady { background: var(--line-soft); color: var(--ink-3); }
    tk-sparkline { display: block; }
    .total { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px var(--s2); color: var(--ink-3); font-size: var(--t-small); }
    .total b { color: var(--ink-2); font-family: var(--font-mono); font-weight: 600; }
    .last { color: var(--ink-2); font-size: 12px; }
    /* phones: one row per topic, about 64px tall, instead of a column of tall tiles */
    .rows { gap: 0; margin: 0 calc(-1 * var(--s2)); }
    .rows li + li { border-top: 1px solid var(--line-soft); }
    .rows .tile {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; grid-template-areas: 'name badge' 'total spark';
      align-items: center; gap: 2px var(--s3); min-height: 64px; padding: 10px var(--s2); border: 0; box-shadow: none;
    }
    @media (hover: hover) { .rows .tile:hover { transform: none; } }
    .rows .tile:active { box-shadow: none; transform: scale(0.98); }
    .rows .head { display: contents; }
    .rows .name { grid-area: name; font-size: 15px; }
    .rows .badge { grid-area: badge; justify-self: end; }
    .rows tk-sparkline { grid-area: spark; justify-self: end; }
    .rows .total { grid-area: total; }
    .rows .total b { color: var(--ink-3); font-family: inherit; font-weight: 500; font-variant-numeric: tabular-nums; }
    .rows .last { display: none; }
  `,
})
export class TopicMultiplesComponent {
  readonly topics = input.required<TopicTrend[]>();
  /** Bucket labels the values are drawn over (complete periods only), for the data table. */
  readonly labels = input.required<string[]>();
  readonly unit = input('month');
  readonly pick = output<string>();

  protected readonly icon = ICON;
  protected readonly fmt = fmtInt;
  private readonly width = hostWidth(960);

  protected readonly basis = BADGE_BASIS;
  protected readonly rows = computed(() => this.width() < ROWS_MAX);
  protected readonly cols = computed(() => {
    const w = this.width();
    return w >= 960 ? 4 : w >= ROWS_MAX ? 2 : 1;
  });
  protected readonly sparkH = computed(() => (this.rows() ? ROW_SPARK.h : SPARK_H));

  /** Sparklines fill the tile: viewBox units equal CSS pixels, so the line stays crisp. */
  protected readonly sparkW = computed(() => {
    if (this.rows()) return ROW_SPARK.w;
    const n = this.cols();
    return Math.max(80, Math.floor((this.width() - GAP * (n - 1)) / n) - TILE_PAD * 2);
  });

  protected readonly tiles = computed<Tile[]>(() =>
    this.topics().map((trend) => ({
      trend, badge: badgeText(trend), aria: describe(trend), last: lastMove(trend.values, this.unit()),
    })),
  );
}
