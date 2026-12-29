import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Resolution } from '../models';
import { fmt1, fmtInt } from '../ui/chart-math';

interface Meter {
  label: string;
  pct: number;
}

interface PriorityBar {
  label: string;
  count: number;
  hours: number;
  widthPct: number;
}

const hours = (h: number): string => `${fmt1(h)} h`;

/** Time to resolve: median and p90, share resolved within 1/3/5 days, median by priority. */
@Component({
  selector: 'app-brief-resolution',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="stats">
      <p class="stat"><span class="k">Median</span> <span class="v">{{ hours(resolution().median_hours) }}</span></p>
      <p class="stat"><span class="k">90th percentile</span> <span class="v">{{ hours(resolution().p90_hours) }}</span></p>
    </div>
    <p class="basis">Across {{ fmt(resolution().count) }} resolved {{ resolution().count === 1 ? 'ticket' : 'tickets' }}</p>

    <h3>Resolved within</h3>
    <ul class="within">
      @for (m of meters(); track m.label) {
        <li>
          <span class="name">{{ m.label }}</span>
          <span class="track" aria-hidden="true"><span class="fill" [style.width.%]="m.pct"></span></span>
          <span class="value">{{ pct(m.pct) }}</span>
        </li>
      }
    </ul>

    @if (priorities().length) {
      <h3>Median by priority</h3>
      <ul class="priority">
        <li class="cols" aria-hidden="true"><span></span><span></span><span>Median</span><span>Tickets</span></li>
        @for (p of priorities(); track p.label) {
          <li>
            <span class="name" [title]="p.label">{{ p.label }}</span>
            <span class="track" aria-hidden="true"><span class="fill" [style.width.%]="p.widthPct"></span></span>
            <span class="value">{{ hours(p.hours) }}</span>
            <span class="count">{{ fmt(p.count) }}</span>
          </li>
        }
      </ul>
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
    }
  `,
  styles: `
    :host { display: block; position: relative; }
    .stats { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s4); }
    .stat { display: flex; flex-direction: column; gap: 2px; margin: 0; }
    .k { color: var(--ink-3); font-size: var(--t-small); }
    .v { color: var(--ink); font-family: var(--font-figure); font-size: var(--t-stat, 32px); letter-spacing: -0.02em; font-weight: var(--w-figure); line-height: 1.15; }
    .basis { margin: var(--s1) 0 0; color: var(--ink-3); font-size: var(--t-small); }
    h3 {
      margin: var(--s4) 0 var(--s2); color: var(--ink-3);
      font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
    }
    ul { display: grid; gap: var(--s2); margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: minmax(0, 8.5em) minmax(0, 1fr) 6ch; align-items: center; gap: var(--s2); }
    .priority li { grid-template-columns: minmax(0, 8.5em) minmax(0, 1fr) 7ch 7ch; }
    .cols { margin-bottom: -4px; color: var(--ink-3); font-size: var(--t-label); text-align: right; }
    .name {
      overflow: hidden; color: var(--ink-2); font-size: var(--t-small); white-space: nowrap;
      mask-image: linear-gradient(90deg, #000 calc(100% - 20px), transparent);
    }
    .track { height: 10px; border-radius: 0 4px 4px 0; background: var(--inset); box-shadow: var(--neu-inset); overflow: hidden; }
    .fill { display: block; height: 100%; min-width: 2px; border-radius: 0 4px 4px 0; background: var(--duty); }
    .value, .count { font-family: var(--font-mono); font-size: var(--t-small); font-variant-numeric: tabular-nums; text-align: right; }
    .value { color: var(--ink); font-weight: 600; }
    .count { color: var(--ink-3); }
    @media (prefers-reduced-motion: no-preference) {
      .fill { animation: grow var(--dur-4, 700ms) var(--ease-out, ease-out) both; transform-origin: left center; }
    }
    @keyframes grow { from { transform: scaleX(0); } }
  `,
})
export class ResolutionPanelComponent {
  readonly resolution = input.required<Resolution>();

  protected readonly fmt = fmtInt;
  protected readonly hours = hours;

  protected readonly meters = computed<Meter[]>(() => {
    const w = this.resolution().within;
    return [
      { label: '1 day', pct: w['1d'] },
      { label: '3 days', pct: w['3d'] },
      { label: '5 days', pct: w['5d'] },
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
