import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Resolution, SeriesPoint } from '../models';
import { fmt1, fmtInt } from '../ui/chart-math';
import { LineChartComponent, LineSeries } from '../ui/line-chart.component';
import { isIncomplete, splitIncomplete } from './trends-model';

interface PriorityBar {
  label: string;
  count: number;
  hours: number;
  widthPct: number;
}

const hours = (h: number): string => `${fmt1(h)} h`;

/** Time to resolve over the period: median per bucket, headline figures and median by priority. */
@Component({
  selector: 'app-trends-resolution',
  standalone: true,
  imports: [LineChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dl class="stats">
      <div><dt>Median</dt><dd>{{ hours(resolution().median_hours) }}</dd></div>
      <div><dt>90th percentile</dt><dd>{{ hours(resolution().p90_hours) }}</dd></div>
      <div><dt>Within 3 days</dt><dd>{{ pct(resolution().within['3d']) }}</dd></div>
      <div><dt>Resolved</dt><dd>{{ fmt(resolution().count) }}</dd></div>
    </dl>
    <div class="body">
      <section class="pane" aria-labelledby="res-month">
        <h3 id="res-month">Median hours per {{ unit() }}</h3>
        <tk-line-chart [labels]="labels()" [series]="lines()" [height]="200" [label]="'Median hours to resolve per ' + unit()" />
      </section>
      @if (priorities().length) {
        <section class="pane" aria-labelledby="res-priority">
          <h3 id="res-priority">Median by priority</h3>
          <ul>
            @for (p of priorities(); track p.label) {
              <li>
                <span class="name" [title]="p.label">{{ p.label }}</span>
                <span class="track" aria-hidden="true"><span class="fill" [style.width.%]="p.widthPct"></span></span>
                <span class="value">{{ hours(p.hours) }}</span>
                <span class="count">{{ fmt(p.count) }}</span>
              </li>
            }
          </ul>
          <p class="key">Hours to resolve, tickets</p>
          <div class="sr-only">
            <table>
            <caption>Median time to resolve by priority</caption>
            <thead><tr><th scope="col">Priority</th><th scope="col">Median hours</th><th scope="col">Tickets</th></tr></thead>
            <tbody>
              @for (p of priorities(); track p.label) {
                <tr><th scope="row">{{ p.label }}</th><td>{{ hours(p.hours) }}</td><td>{{ fmt(p.count) }}</td></tr>
              }
            </tbody>
          </table>
          </div>
        </section>
      }
    </div>
  `,
  styles: `
    :host { position: relative; display: block; min-width: 0; container: res / inline-size; }
    .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--s3); margin: 0 0 var(--s4); }
    .stats div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    dt { color: var(--ink-3); font-size: var(--t-small); }
    dd { margin: 0; color: var(--ink); font-family: var(--font-figure); font-size: 24px; font-weight: var(--w-figure); line-height: 1.2; letter-spacing: -0.02em; }
    .body { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--s5); }
    .pane { display: flex; flex-direction: column; gap: var(--s3); min-width: 0; }
    h3 { color: var(--ink-2); font-size: var(--t-small); font-weight: 600; }
    ul { display: grid; gap: var(--s3); margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: minmax(0, 8.5em) minmax(0, 1fr) 7ch 5ch; align-items: center; gap: var(--s2); }
    .name {
      overflow: hidden; color: var(--ink-2); font-size: var(--t-small); white-space: nowrap;
      mask-image: linear-gradient(90deg, #000 calc(100% - 20px), transparent);
    }
    .track { height: 10px; border-radius: 0 4px 4px 0; background: var(--inset); box-shadow: var(--neu-inset); overflow: hidden; }
    .fill { display: block; height: 100%; min-width: 2px; border-radius: 0 4px 4px 0; background: var(--c-single); }
    .value, .count { font-family: var(--font-mono); font-size: var(--t-small); font-variant-numeric: tabular-nums; text-align: right; }
    .value { color: var(--ink); font-weight: 600; }
    .count { color: var(--ink-3); }
    .key { margin: 0; color: var(--ink-3); font-size: 12px; text-align: right; }
    @container res (min-width: 760px) {
      .body { grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); }
      .body .pane + .pane { padding-left: var(--s5); border-left: 1px solid var(--line); }
    }
    @container res (max-width: 420px) {
      .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    }
    @media (prefers-reduced-motion: no-preference) {
      .fill { animation: grow var(--dur-4, 700ms) var(--ease-out, ease-out) both; transform-origin: left center; }
    }
    @keyframes grow { from { transform: scaleX(0); } }
  `,
})
export class ResolutionTrendComponent {
  readonly resolution = input.required<Resolution>();
  readonly series = input.required<SeriesPoint[]>();
  readonly unit = input('month');

  protected readonly fmt = fmtInt;
  protected readonly hours = hours;

  protected readonly labels = computed(() => this.series().map((p) => p.label));

  /** Median per bucket; incomplete buckets are faded because tickets opened late may not be resolved yet. */
  protected readonly lines = computed<LineSeries[]>(() => {
    const s = this.series();
    const split = splitIncomplete(
      s.map((p) => p.median_resolution_hours),
      s.map(isIncomplete),
    );
    const faded = split.incomplete.some((v) => v !== null);
    return [
      { name: 'Median hours', values: split.complete, style: 'solid', color: 'var(--duty)' },
      ...(faded
        ? [{ name: `Incomplete ${this.unit()}`, values: split.incomplete, style: 'partial' as const, color: 'var(--duty)' }]
        : []),
    ];
  });

  protected readonly priorities = computed<PriorityBar[]>(() => {
    const rows = this.resolution().by_priority;
    const max = Math.max(0, ...rows.map((r) => r.median_hours));
    return rows.map((r) => ({
      label: r.label,
      count: r.count,
      hours: r.median_hours,
      widthPct: max > 0 ? Math.round((r.median_hours / max) * 1000) / 10 : 0,
    }));
  });

  protected pct(v: number): string {
    return `${fmt1(v)}%`;
  }
}
