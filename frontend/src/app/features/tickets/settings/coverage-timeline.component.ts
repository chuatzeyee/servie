import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { Dataset, SourceDataset } from '../models';
import { addDays, parseIso, toIso } from '../state/period';
import { fmtInt, hostWidth } from '../ui/chart-math';
import { DATASET_LABEL, coveredSpans, gapDays, monthTicks, plural, spanText, timelineDomain, xOf } from './sources-model';

type SegmentKind = 'covered' | 'gap' | 'acked' | 'missing';

interface Segment {
  kind: SegmentKind;
  x: number;
  w: number;
  title: string;
  detail: string;
}

interface Lane {
  dataset: Dataset;
  label: string;
  sub: string;
  y: number;
  segments: Segment[];
}

interface AxisLabel {
  x: number;
  text: string;
}

const GUTTER = 148; // lane labels
const GUTTER_NARROW = 116; // phones: the bars keep most of the width
const NARROW_W = 480;
const RIGHT = 12;
const LANE_H = 52;
const BAR_H = 16;
const AXIS_H = 40;
const MIN_W = 3;
let nextId = 0;
const COLOR: Record<Dataset, string> = { interaction: 'var(--c-walkup, #3fb8a8)', incident: 'var(--c-incident, #e8344e)' };

/** Months axis with one lane per dataset: covered spans, hatched gaps, grey acknowledged gaps, missing tail. */
@Component({
  selector: 'app-coverage-timeline',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul class="legend" aria-hidden="true">
      <li><span class="key covered"></span>Tickets on file</li>
      <li><span class="key gap"></span>Gap (no tickets for over a week)</li>
      <li><span class="key acked"></span>Acknowledged gap</li>
      <li><span class="key missing"></span>Not uploaded yet</li>
    </ul>
    <div class="plot">
      <svg [attr.viewBox]="'0 0 ' + width() + ' ' + height()" [attr.width]="width()" [attr.height]="height()"
        role="group" aria-label="Data coverage by month">
        <defs>
          <pattern [id]="hatchId" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" class="hatch" />
          </pattern>
          <pattern [id]="warnHatchId" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" class="hatch warn" />
          </pattern>
        </defs>
        @for (t of grid(); track t) {<line class="grid" [attr.x1]="t" [attr.x2]="t" y1="4" [attr.y2]="axisY()" />}
        @for (l of lanes(); track l.dataset) {
          <text class="lane-label" x="0" [attr.y]="l.y - 2">{{ l.label }}</text>
          <text class="lane-sub" x="0" [attr.y]="l.y + 14">{{ l.sub }}</text>
          <line class="track" [attr.x1]="gutter()" [attr.x2]="width() - right" [attr.y1]="l.y" [attr.y2]="l.y" />
          @for (s of l.segments; track $index) {
            <rect [class]="'seg ' + s.kind" tabindex="0" role="img" [attr.aria-label]="s.title + '. ' + s.detail"
              [attr.x]="s.x" [attr.y]="l.y - barH / 2" [attr.width]="s.w" [attr.height]="barH" rx="3"
              [attr.fill]="fill(s.kind, l.dataset)" (pointerenter)="show(s, l.y)" (pointerleave)="hide()"
              (focus)="show(s, l.y)" (blur)="hide()" />
          }
        }
        <line class="axis" [attr.x1]="gutter()" [attr.x2]="width() - right" [attr.y1]="axisY()" [attr.y2]="axisY()" />
        @for (t of monthMarks(); track t) {<line class="tick" [attr.x1]="t" [attr.x2]="t" [attr.y1]="axisY()" [attr.y2]="axisY() + 4" />}
        @for (m of monthLabels(); track m.x) {<text class="month" [attr.x]="m.x" [attr.y]="axisY() + 17">{{ m.text }}</text>}
        @for (y of yearLabels(); track y.x) {<text class="year" [attr.x]="y.x" [attr.y]="axisY() + 34">{{ y.text }}</text>}
        <line class="today" [attr.x1]="todayX()" [attr.x2]="todayX()" y1="2" [attr.y2]="axisY()" />
      </svg>
      @if (tip(); as t) {
        <div class="tip" aria-hidden="true" [style.left.px]="t.x" [style.top.px]="t.y" [class.flip]="t.flip">
          <strong>{{ t.title }}</strong><span>{{ t.detail }}</span>
        </div>
      }
    </div>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .legend { display: flex; flex-wrap: wrap; gap: var(--s1) var(--s4); margin: 0 0 var(--s3); padding: 0; list-style: none; color: var(--ink-3); font-size: 12.5px; }
    .legend li { display: inline-flex; align-items: center; gap: 7px; }
    .key { width: 18px; height: 10px; border-radius: 2px; }
    .key.covered { background: linear-gradient(90deg, var(--c-walkup) 50%, var(--c-incident) 50%); }
    .key.gap { background: repeating-linear-gradient(45deg, var(--c-hatch) 0 2px, var(--c-hatch-bg) 2px 5px); }
    .key.acked { background: var(--ink-4); }
    .key.missing { background: repeating-linear-gradient(45deg, var(--warn) 0 2px, transparent 2px 5px); outline: 1px solid color-mix(in srgb, var(--warn) 50%, transparent); }
    .plot { position: relative; }
    svg { display: block; overflow: visible; }
    .grid { stroke: var(--c-grid); stroke-width: 1; }
    .track { stroke: var(--line); stroke-width: 1; }
    .axis { stroke: var(--c-axis); }
    .tick { stroke: var(--line-strong); }
    .lane-label { fill: var(--ink); font-size: 14px; font-weight: 600; }
    .lane-sub { fill: var(--ink-3); font-size: 12px; font-family: var(--font-mono); }
    .month { fill: var(--ink-3); font-size: 11.5px; text-anchor: middle; }
    .year { fill: var(--ink-2); font-size: 12px; font-weight: 600; font-family: var(--font-mono); }
    .hatch { stroke: var(--c-hatch); stroke-width: 2; }
    .hatch.warn { stroke: var(--warn); stroke-opacity: 0.75; }
    .seg { cursor: default; outline: none; transform-box: fill-box; transform-origin: left center; animation: draw var(--dur-4) var(--ease-out) backwards; }
    @keyframes draw { from { transform: scaleX(0); opacity: 0; } }
    .seg.gap { stroke: var(--c-hatch); stroke-width: 1; }
    .seg.missing { stroke: color-mix(in srgb, var(--warn) 60%, transparent); stroke-width: 1; }
    .seg:focus-visible { stroke: var(--ink); stroke-width: 2; }
    @media (hover: hover) { .seg:hover { stroke: var(--ink); stroke-width: 2; } }
    .today { stroke: var(--duty); stroke-width: 1.5; stroke-dasharray: 3 3; }
    .tip {
      position: absolute; z-index: 5; transform: translate(-50%, 10px); pointer-events: none;
      display: flex; flex-direction: column; gap: 2px; max-width: 280px; padding: 8px 12px; border-radius: var(--r1);
      background: var(--popover); border: 1px solid var(--line-strong); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
      font-size: var(--t-small); line-height: 1.4; color: var(--ink-2);
    }
    .tip.flip { transform: translate(-100%, 10px); }
    .tip strong { color: var(--ink); font-weight: 600; }
  `,
})
export class CoverageTimelineComponent {
  readonly datasets = input.required<SourceDataset[]>();
  readonly today = input.required<Date>();

  protected readonly width = hostWidth(960);
  protected readonly gutter = computed(() => (this.width() < NARROW_W ? GUTTER_NARROW : GUTTER));
  protected readonly right = RIGHT;
  protected readonly barH = BAR_H;
  protected readonly hatchId = `cov-hatch-${nextId++}`;
  protected readonly warnHatchId = `${this.hatchId}-warn`;
  protected readonly tip = signal<{ x: number; y: number; title: string; detail: string; flip: boolean } | null>(null);

  private readonly domain = computed(() => timelineDomain(this.datasets(), this.today()));
  private readonly plotW = computed(() => Math.max(1, this.width() - this.gutter() - RIGHT));
  protected readonly height = computed(() => this.datasets().length * LANE_H + AXIS_H + 8);
  protected readonly axisY = computed(() => this.datasets().length * LANE_H + 8);
  private readonly ticks = computed(() => monthTicks(this.domain()));
  protected readonly monthMarks = computed(() => this.ticks().map((t) => this.x(t.iso)));
  protected readonly grid = computed(() =>
    this.ticks().filter((t, i) => t.yearStart || i === 0).map((t) => this.x(t.iso)),
  );
  protected readonly todayX = computed(() => this.x(toIso(this.today())));

  /** Month names where they fit: every month, every quarter or none. */
  protected readonly monthLabels = computed<AxisLabel[]>(() => {
    const ticks = this.ticks().slice(0, -1);
    const monthW = this.plotW() / Math.max(1, ticks.length);
    const every = monthW >= 34 ? 1 : monthW * 3 >= 34 ? 3 : 0;
    if (!every) return [];
    return ticks
      .filter((t) => every === 1 || ['Jan', 'Apr', 'Jul', 'Oct'].includes(t.month))
      .map((t) => ({ x: this.x(t.iso) + monthW / 2, text: t.month }));
  });

  protected readonly yearLabels = computed<AxisLabel[]>(() =>
    this.ticks()
      .slice(0, -1)
      .filter((t, i) => t.yearStart || i === 0)
      .map((t) => ({ x: this.x(t.iso) + 2, text: String(t.year) })),
  );

  protected readonly lanes = computed<Lane[]>(() =>
    this.datasets().map((ds, i) => ({
      dataset: ds.dataset,
      label: DATASET_LABEL[ds.dataset],
      sub: ds.rows ? plural(ds.rows, 'ticket') : 'Nothing uploaded yet',
      y: i * LANE_H + LANE_H / 2 + 4,
      segments: this.segments(ds),
    })),
  );

  protected fill(kind: SegmentKind, dataset: Dataset): string {
    if (kind === 'covered') return COLOR[dataset];
    if (kind === 'acked') return 'var(--ink-4)';
    return `url(#${kind === 'missing' ? this.warnHatchId : this.hatchId})`;
  }

  protected show(s: Segment, laneY: number): void {
    const x = s.x + s.w / 2;
    this.tip.set({ x: Math.max(this.gutter(), x), y: laneY + BAR_H / 2, title: s.title, detail: s.detail, flip: x > this.width() - 160 });
  }

  protected hide(): void {
    this.tip.set(null);
  }

  private x(iso: string): number {
    return this.gutter() + xOf(iso, this.domain(), this.plotW());
  }

  /** A day-inclusive span drawn from the start of `from` to the end of `to`. */
  private rect(kind: SegmentKind, from: string, to: string, title: string, detail: string): Segment {
    const x = this.x(from);
    const end = this.x(toIso(addDays(parseIso(to), 1)));
    return { kind, x, w: Math.max(MIN_W, end - x), title, detail };
  }

  private segments(ds: SourceDataset): Segment[] {
    const name = DATASET_LABEL[ds.dataset];
    const covered = coveredSpans(ds).map((s) => this.rect('covered', s.from, s.to, `${name} on file`, spanText(s.from, s.to)));
    const gaps = ds.gaps.map((g) =>
      this.rect(
        g.acknowledged ? 'acked' : 'gap',
        g.from,
        g.to,
        g.acknowledged ? `Acknowledged gap, ${spanText(g.from, g.to)}` : `No ${name.toLowerCase()}, ${spanText(g.from, g.to)}`,
        g.acknowledged ? g.reason || 'No reason given' : `${fmtInt(gapDays(g))} days without tickets`,
      ),
    );
    const today = toIso(this.today());
    const missing =
      ds.missing_since && ds.missing_since <= today
        ? [this.rect('missing', ds.missing_since, today, `No ${name.toLowerCase()} since ${spanText(ds.missing_since, ds.missing_since)}`, 'Upload the latest export to fill this in')]
        : [];
    return [...covered, ...gaps, ...missing];
  }
}
