import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { CHART_LAYOUT, fmt1, fmtInt, hostWidth, labelSpacing, niceMax, thin, ticks, toViewBoxX } from './chart-math';
import { isMouse } from './motion';

/** solid = the measure; dashed = a comparison; ghost = a reference (average); partial = an incomplete period. */
export type LineStyle = 'solid' | 'dashed' | 'ghost' | 'partial';
/** How values print: auto = up to one decimal, int = whole numbers, pct = one decimal with '%'. */
export type LineFormat = 'auto' | 'int' | 'pct';

export interface LineSeries {
  name: string;
  values: (number | null)[];
  style: LineStyle;
  color?: string;
}

interface DrawnSeries {
  name: string;
  style: LineStyle;
  color: string;
  d: string;
  dots: { x: number; y: number }[]; // isolated points that have no neighbour to join
  values: (number | null)[];
}

const PALETTE = ['var(--c-single, #ff6b1a)', 'var(--c-enquiry, #7c9cf0)', 'var(--c-walkup, #3fb8a8)', 'var(--c-incident, #e8344e)'];
const GHOST = 'var(--ink-3, #948a78)';
/** 'Oct 2025': a month bucket label, shortened to its month on the axis. */
const MONTH_YEAR = /^([A-Z][a-z]{2}) (\d{4})$/;
const DASH: Record<LineStyle, string | null> = { solid: null, dashed: '6 4', ghost: '2 4', partial: '4 3' };
const END_LABEL_ROOM = 52;
const LABEL_MIN_GAP = 14;
const layout = { ...CHART_LAYOUT.compact, right: END_LABEL_ROOM };

let nextId = 0;

/**
 * Multi-series line chart on one axis; null values break the line. A crosshair readout follows the mouse,
 * the keyboard (arrow keys) and a finger (press and drag; it stays after lifting until a tap elsewhere).
 * Lines draw in from the left on first paint; incomplete periods are dashed with a hollow end marker.
 */
@Component({
  selector: 'tk-line-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onDocumentPointer($event)' },
  template: `
    <figure>
      @if (drawn().length > 1) {
        <ul class="legend" aria-hidden="true">
          @for (s of drawn(); track s.name) {
            <li><svg width="18" height="4"><line x1="1" y1="2" x2="17" y2="2" [attr.stroke]="s.color" [attr.stroke-dasharray]="dashOf(s.style)" /></svg>{{ s.name }}</li>
          }
        </ul>
      }
      <div class="wrap">
        <svg [attr.viewBox]="'0 0 ' + width() + ' ' + height()" [attr.height]="height()" [attr.font-size]="layout.font">
          <defs><clipPath [id]="clipId"><rect class="reveal" [attr.x]="0" [attr.y]="0" [attr.width]="width()" [attr.height]="height()" /></clipPath></defs>
          @for (t of axis(); track t.v) {
            <line class="grid" [attr.x1]="layout.left" [attr.x2]="width() - layout.right" [attr.y1]="t.y" [attr.y2]="t.y" />
            <text class="tick" [attr.x]="layout.left - 6" [attr.y]="t.y" text-anchor="end" dominant-baseline="middle">{{ t.label }}</text>
          }
          @for (l of xLabels(); track l.i) {
            <text class="tick" [attr.x]="l.x" [attr.y]="height() - layout.bottom / 2 + 2" text-anchor="middle" dominant-baseline="middle">{{ l.text }}</text>
          }
          @if (cursor(); as c) {
            <line class="cross" x1="0" x2="0" [attr.y1]="layout.top" [attr.y2]="baseY()" [style.transform]="'translateX(' + c.x + 'px)'" />
          }
          <g [attr.clip-path]="clipUrl">
            @for (s of drawn(); track s.name) {
              <path [class]="'line ' + s.style" [attr.d]="s.d" [attr.stroke]="s.color" [attr.stroke-dasharray]="dashOf(s.style)" />
              @for (p of s.dots; track $index) {<circle class="dot" [attr.cx]="p.x" [attr.cy]="p.y" r="4" [attr.fill]="s.color" />}
            }
          </g>
          @for (e of endLabels(); track e.name) {
            <g class="end-g">
              <circle class="dot" [class.hollow]="e.hollow" [attr.cx]="e.x" [attr.cy]="e.y" r="4" [attr.fill]="e.hollow ? 'var(--card)' : e.color" [attr.stroke]="e.hollow ? e.color : null" />
              <text class="end" [attr.x]="e.x + 8" [attr.y]="e.labelY" dominant-baseline="middle">{{ e.text }}</text>
            </g>
          }
          @if (cursor(); as c) {
            @for (d of c.dots; track $index) {<circle class="dot cdot" [attr.cx]="c.x" [attr.cy]="d.y" r="4" [attr.fill]="d.color" />}
          }
          <g class="plot" tabindex="0" role="group" [attr.aria-label]="label() + '. Use the arrow keys to read values.'"
            (focus)="focusPlot()" (blur)="onBlur()" (keydown)="onKey($event)"
            (pointerdown)="onDown($event)" (pointermove)="onPointer($event)" (pointerup)="dragging = false"
            (pointercancel)="dragging = false" (pointerleave)="onLeave($event)">
            <rect [attr.x]="layout.left" [attr.y]="layout.top" [attr.width]="plotW()" [attr.height]="plotH()" />
          </g>
        </svg>
        @if (cursor(); as c) {
          <div class="tip" [class.docked]="sticky()" [class.flip]="c.x > width() * 0.6" [class.low]="c.low"
            [style.left.%]="sticky() ? null : (c.x / width()) * 100" [style.top.px]="sticky() ? null : c.low ? baseY() : layout.top" aria-hidden="true">
            <span class="muted">{{ c.label }}</span>
            @for (r of c.rows; track r.name) {
              <span class="tl"><svg width="14" height="4"><line x1="1" y1="2" x2="13" y2="2" [attr.stroke]="r.color" [attr.stroke-dasharray]="dashOf(r.style)" /></svg><b>{{ r.value }}</b> {{ r.name }}</span>
            } @empty {
              <span class="tl">No data</span>
            }
          </div>
        }
      </div>
      <p class="sr-only" aria-live="polite">{{ readout() }}</p>
      <div class="sr-only">
        <table>
          <caption>{{ label() }}</caption>
          <thead><tr><th scope="col">Period</th>@for (s of series(); track s.name) {<th scope="col">{{ s.name }}</th>}</tr></thead>
          <tbody>
            @for (l of labels(); track $index; let i = $index) {
              <tr><th scope="row">{{ l }}</th>@for (s of series(); track s.name) {<td>{{ s.values[i] ?? '' }}</td>}</tr>
            }
          </tbody>
        </table>
      </div>
    </figure>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    figure { margin: 0; }
    .wrap { position: relative; }
    svg { display: block; overflow: visible; }
    .wrap > svg { width: 100%; -webkit-user-select: none; user-select: none; }
    .grid { stroke: var(--line); stroke-width: 1; }
    .tick, .end { fill: var(--ink-3); font-family: var(--font-mono); }
    .end { fill: var(--ink-2); font-weight: 600; paint-order: stroke; stroke: var(--card); stroke-width: 4px; stroke-linejoin: round; }
    .line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .line.ghost { stroke-width: 1.75; }
    .legend line, .tl line { stroke-width: 2; }
    .dot { stroke: var(--card, #1b1815); stroke-width: 2; }
    .dot.hollow { stroke-width: 2; }
    .cross { stroke: var(--ink-3); stroke-width: 1; transition: transform var(--dur-1) var(--ease-out); }
    .cdot { transition: cx var(--dur-1) var(--ease-out), cy var(--dur-1) var(--ease-out); }
    .plot { outline: none; cursor: crosshair; touch-action: pan-y; }
    .plot rect { fill: transparent; }
    .plot:focus-visible rect { stroke: var(--duty); stroke-width: 2; }
    .legend { display: flex; flex-wrap: wrap; gap: 6px var(--s3); margin: 0 0 var(--s2); padding: 0; list-style: none; color: var(--ink-2); font-size: 12px; }
    .legend li { display: inline-flex; align-items: center; gap: 6px; }
    .tip {
      position: absolute; z-index: 5; pointer-events: none; transform: translateX(12px);
      display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; white-space: nowrap;
      background: var(--popover); border: 1px solid var(--line-strong); border-radius: var(--r1);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); font-size: 12px; color: var(--ink-2);
      transition: left var(--dur-1) var(--ease-out), top var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
      animation: tip-in var(--dur-1) var(--ease-out) backwards;
    }
    .tip.flip { transform: translateX(calc(-100% - 12px)); }
    .tip.low { transform: translate(12px, -100%); }
    .tip.low.flip { transform: translate(calc(-100% - 12px), -100%); }
    /* a finger set the cursor: the readout docks under the chart instead of covering the lines */
    .tip.docked { position: static; transform: none; flex-direction: row; flex-wrap: wrap; gap: 4px 14px; margin-top: var(--s2);
      white-space: normal; box-shadow: none; background: var(--raise); border-color: var(--line); font-size: 13px; }
    .tip.docked .muted { flex-basis: 100%; }
    @keyframes tip-in { from { opacity: 0; } }
    .tl { display: flex; align-items: center; gap: 6px; }
    .tl b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .muted { color: var(--ink-3); }
    @media (prefers-reduced-motion: no-preference) {
      .reveal { transform-box: fill-box; transform-origin: left center; animation: reveal var(--dur-4) var(--ease-out) backwards; }
      .end-g { animation: end-in var(--dur-2) var(--ease-out) calc(var(--dur-4) - var(--dur-1)) backwards; }
    }
    @media (prefers-reduced-motion: reduce) { .tip, .cross, .cdot { transition: none; } }
    @keyframes reveal { from { transform: scaleX(0); } }
    @keyframes end-in { from { opacity: 0; } }
    .sr-only { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class LineChartComponent {
  readonly labels = input.required<string[]>();
  readonly series = input.required<LineSeries[]>();
  readonly height = input(220);
  readonly label = input.required<string>();
  readonly format = input<LineFormat>('auto');
  /** Bucket index another chart is pointing at (shared crosshair across charts on one time axis). */
  readonly syncIndex = input<number | null>(null);
  /** The bucket under this chart's crosshair (null when it leaves), for syncing sibling charts. */
  readonly activeChange = output<number | null>();

  protected readonly layout = layout;
  protected readonly width = hostWidth(640);
  protected readonly active = signal<number | null>(null);
  protected readonly clipId = `tk-line-clip-${nextId++}`;
  protected readonly clipUrl = `url(#${this.clipId})`;
  protected dragging = false;
  private lastPointer = 'mouse';
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly sticky = signal(false); // a finger set the cursor; keep it after lifting

  protected readonly baseY = computed(() => this.height() - layout.bottom);
  protected readonly plotH = computed(() => Math.max(0, this.baseY() - layout.top));
  protected readonly plotW = computed(() => Math.max(0, this.width() - layout.left - layout.right));

  private readonly max = computed(() =>
    niceMax(Math.max(0, ...this.series().flatMap((s) => s.values.filter((v): v is number => v !== null)))),
  );

  protected readonly axis = computed(() => ticks(this.max()).map((v) => ({ v, y: this.y(v), label: this.fmt(v, true) })));

  /**
   * Thinned x labels; the first and last bucket are always labelled. Month buckets ('Oct 2025')
   * read 'Oct' on the axis, with the year kept on the first tick and on January (the tooltip
   * keeps the full label), so narrow screens do not overlap them.
   */
  protected readonly xLabels = computed(() => {
    const labels = this.labels().map((t, i) => {
      const m = MONTH_YEAR.exec(t);
      return m && i > 0 && m[1] !== 'Jan' ? m[1] : t;
    });
    const n = labels.length;
    const gap = labelSpacing(labels, layout.font, layout.labelGap);
    const visible = thin(labels, Math.floor(this.plotW() / gap));
    const step = n > 1 ? this.plotW() / (n - 1) : 0;
    const lastShown = visible.lastIndexOf(true);
    if (n > 1 && lastShown !== n - 1) {
      if ((n - 1 - lastShown) * step < gap) visible[lastShown] = false;
      visible[n - 1] = true;
    }
    return labels.map((text, i) => ({ i, text, x: this.x(i) })).filter((l) => visible[l.i]);
  });

  protected readonly drawn = computed<DrawnSeries[]>(() =>
    this.series().map((s, i) => ({
      name: s.name,
      style: s.style,
      color: s.color ?? (s.style === 'ghost' ? GHOST : PALETTE[i % PALETTE.length]),
      values: s.values,
      ...this.trace(s.values),
    })),
  );

  /** End value labels: the first series, plus the second when there are only two measured lines. */
  protected readonly endLabels = computed(() => {
    const drawn = this.drawn();
    const measured = drawn.filter((s) => s.style === 'solid');
    const picked = [drawn[0], ...(measured.length === 2 && drawn.length <= 3 ? [measured[1]] : [])].filter((s) => !!s);
    const partial = drawn.find((s) => s.style === 'partial');
    const ends = [...new Set(picked)].flatMap((s) => {
      const i = lastIndex(s.values);
      if (i < 0) return [];
      const v = s.values[i] ?? 0;
      return [{ name: s.name, x: this.x(i), y: this.y(v), labelY: this.y(v), text: this.fmt(v), color: s.color, hollow: false }];
    });
    if (partial) {
      const i = lastIndex(partial.values);
      const v = i >= 0 ? partial.values[i] ?? 0 : 0;
      if (i >= 0) ends.push({ name: partial.name, x: this.x(i), y: this.y(v), labelY: this.y(v), text: this.fmt(v), color: partial.color, hollow: true });
    }
    // nudge labels apart when two ends sit close together
    const sorted = [...ends].sort((a, b) => a.labelY - b.labelY);
    sorted.forEach((e, k) => {
      const prev = sorted[k - 1];
      if (prev && Math.abs(e.x - prev.x) < 40 && e.labelY - prev.labelY < LABEL_MIN_GAP) e.labelY = prev.labelY + LABEL_MIN_GAP;
    });
    return ends;
  });

  protected readonly cursor = computed(() => {
    const i = this.active() ?? this.syncIndex();
    if (i === null || i < 0 || i >= this.labels().length) return null;
    const series = this.drawn();
    const present = series.filter((s) => s.values[i] != null);
    const ys = present.map((s) => this.y(s.values[i] ?? 0));
    return {
      x: this.x(i),
      label: this.labels()[i] ?? '',
      // values in the upper half: the readout moves to the bottom so it never covers the lines
      low: ys.length > 0 && Math.max(...ys) < layout.top + this.plotH() * 0.5,
      dots: present.map((s) => ({ y: this.y(s.values[i] ?? 0), color: s.color })),
      // series with no value here (e.g. an incomplete-period segment) stay out of the readout
      rows: present.map((s) => ({ name: s.name, color: s.color, style: s.style, value: this.fmt(s.values[i] ?? 0) })),
    };
  });

  protected readonly readout = computed(() => {
    const c = this.cursor();
    return c ? `${c.label}: ${c.rows.map((r) => `${r.name} ${r.value}`).join(', ') || 'no data'}` : '';
  });

  constructor() {
    effect(() => {
      const i = this.active();
      untracked(() => this.activeChange.emit(i));
    });
  }

  protected dashOf(style: LineStyle): string | null {
    return DASH[style];
  }

  protected focusPlot(): void {
    // a tap focuses the plot too; only the keyboard should jump to the latest point
    if (this.lastPointer !== 'mouse' && this.lastPointer !== 'keyboard') return;
    if (this.active() === null && this.labels().length) this.active.set(this.labels().length - 1);
  }

  protected onBlur(): void {
    if (!this.sticky()) this.active.set(null);
  }

  protected onKey(event: KeyboardEvent): void {
    this.lastPointer = 'keyboard';
    const last = this.labels().length - 1;
    const current = this.active() ?? last;
    const next: Record<string, number> = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last };
    if (!(event.key in next) || last < 0) return;
    event.preventDefault();
    this.active.set(Math.max(0, Math.min(last, next[event.key])));
  }

  protected onDown(event: PointerEvent): void {
    this.lastPointer = isMouse(event) ? 'mouse' : event.pointerType;
    if (isMouse(event)) return;
    this.dragging = true;
    this.sticky.set(true);
    this.onPointer(event, true);
  }

  protected onPointer(event: PointerEvent, force = false): void {
    if (!isMouse(event) && !this.dragging && !force) return;
    const svg = (event.currentTarget as SVGGElement).ownerSVGElement;
    const n = this.labels().length;
    if (!svg || !n) return;
    const vx = toViewBoxX(event.clientX, svg.getBoundingClientRect(), this.width());
    const step = n > 1 ? this.plotW() / (n - 1) : 1;
    this.active.set(n > 1 ? Math.max(0, Math.min(n - 1, Math.round((vx - layout.left) / step))) : 0);
  }

  protected onLeave(event: PointerEvent): void {
    if (isMouse(event)) this.active.set(null);
  }

  /** A tap outside the chart clears a finger-set crosshair. */
  protected onDocumentPointer(event: PointerEvent): void {
    if (!this.sticky() || this.host.nativeElement.contains(event.target as Node)) return;
    this.sticky.set(false);
    this.active.set(null);
  }

  private fmt(v: number, axis = false): string {
    switch (this.format()) {
      case 'int':
        return fmtInt(v);
      case 'pct':
        return axis ? `${fmt1(v)}%` : `${v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
      default:
        return fmt1(v);
    }
  }

  private x(i: number): number {
    const n = this.labels().length;
    return n > 1 ? layout.left + (i * this.plotW()) / (n - 1) : layout.left + this.plotW() / 2;
  }

  private y(value: number): number {
    return this.baseY() - (Math.max(0, value) / this.max()) * this.plotH();
  }

  /** Path that restarts after every null, plus dots for points with no neighbour to join. */
  private trace(values: (number | null)[]): Pick<DrawnSeries, 'd' | 'dots'> {
    const parts = values.map((v, i) => (v === null ? null : { i, x: this.x(i), y: this.y(v) }));
    const d = parts
      .map((p, i) => (p ? `${parts[i - 1] ? 'L' : 'M'}${p.x},${p.y}` : ''))
      .join('');
    const dots = parts.filter((p, i): p is { i: number; x: number; y: number } => !!p && !parts[i - 1] && !parts[i + 1]);
    return { d, dots: dots.map(({ x, y }) => ({ x, y })) };
  }
}

function lastIndex(values: (number | null)[]): number {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return i;
  return -1;
}
