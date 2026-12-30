import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { fmtInt, hostWidth } from './chart-math';

const PAD = 5; // room for the end dot (r = 4) plus its surface ring

let nextId = 0;

interface SparkGeometry {
  line: string;
  area: string;
  end: { x: number; y: number };
}

/**
 * Tiny 0-based trend line with an end dot. The SVG is decorative; the values live in a visually hidden
 * data table built from <span>s with ARIA table roles, because a <table> is not valid inside the
 * KPI tile's <button>. Inside a control the table does not reach the control's name (Chrome leaves
 * role="table" content out of name-from-content), so a host control must name itself with the values,
 * as tk-kpi-tile does.
 */
@Component({
  selector: 'tk-sparkline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.fluid]': 'fluid()' },
  template: `
    @if (geometry(); as g) {
      <svg [attr.viewBox]="'0 0 ' + w() + ' ' + height()" [attr.width]="w()" [attr.height]="height()"
        aria-hidden="true" focusable="false">
        <defs><clipPath [id]="clipId"><rect class="reveal" x="0" y="-4" [attr.width]="w()" [attr.height]="height() + 8" /></clipPath></defs>
        <g [attr.clip-path]="clipUrl">
          <path class="area" [attr.d]="g.area" [attr.fill]="color()" />
          <path class="line" [attr.d]="g.line" [attr.stroke]="color()" />
        </g>
        <circle class="end" [attr.cx]="g.end.x" [attr.cy]="g.end.y" r="4" [attr.fill]="color()" />
      </svg>
      <span class="sr-only" role="table" [attr.aria-label]="caption()">
        <span role="row"><span role="columnheader">Point</span> <span role="columnheader">Value</span></span>
        @for (r of tableRows(); track $index) {
          <span role="row"><span role="rowheader">{{ r.point }}</span> <span role="cell">{{ r.value }}</span></span>
        }
      </span>
    }
  `,
  styles: `
    :host { position: relative; display: inline-block; line-height: 0; }
    :host(.fluid) { display: block; width: 100%; }
    svg { overflow: visible; }
    .line, .area { transition: d var(--dur-3) var(--ease-out); }
    .end { transition: cx var(--dur-3) var(--ease-out), cy var(--dur-3) var(--ease-out); }
    @media (prefers-reduced-motion: no-preference) {
      .reveal { transform-box: fill-box; transform-origin: left center; animation: reveal var(--dur-3) var(--ease-out) both; }
      .end { transform-box: fill-box; transform-origin: center; animation: pop var(--dur-2) var(--ease-out) var(--dur-3) both; }
    }
    @keyframes reveal { from { transform: scaleX(0); } }
    @keyframes pop { from { opacity: 0; transform: scale(0.6); } }
    .line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .area { fill-opacity: 0.1; stroke: none; }
    circle { stroke: var(--card, #1b1815); stroke-width: 2; }
    .sr-only {
      position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px;
      overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; border: 0;
    }
  `,
})
export class SparklineComponent {
  readonly values = input.required<number[]>();
  readonly width = input(120);
  readonly height = input(32);
  readonly color = input('var(--duty)');
  readonly label = input('');
  /** Fill the host's width (the width input is then ignored). */
  readonly fluid = input(false);

  private readonly hostW = hostWidth(120);
  protected readonly w = computed(() => (this.fluid() ? Math.max(PAD * 4, this.hostW()) : this.width()));
  protected readonly clipId = `tk-spark-clip-${nextId++}`;
  protected readonly clipUrl = `url(#${this.clipId})`;

  protected readonly caption = computed(() => this.label() || 'Trend');

  protected readonly tableRows = computed(() => {
    const values = this.values();
    const n = values.length;
    return values.map((v, i) => ({
      point: `${i + 1} of ${n}${i === n - 1 ? ' (latest)' : ''}`,
      value: fmtInt(v),
    }));
  });

  protected readonly geometry = computed<SparkGeometry | null>(() => {
    const values = this.values();
    if (!values.length) return null;
    const max = Math.max(0, ...values);
    const plotW = this.w() - PAD * 2;
    const plotH = this.height() - PAD * 2;
    const base = PAD + plotH;
    const step = values.length > 1 ? plotW / (values.length - 1) : 0;
    const pts = values.map((v, i) => ({
      x: values.length > 1 ? PAD + i * step : PAD + plotW / 2,
      y: max > 0 ? base - (Math.max(0, v) / max) * plotH : base,
    }));
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${p.x},${p.y}`).join('');
    const first = pts[0];
    const end = pts[pts.length - 1];
    return { line, area: `${line}L${end.x},${base}L${first.x},${base}Z`, end };
  });
}
