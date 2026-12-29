import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX, lucideZoomIn } from '@ng-icons/lucide';
import { SeriesPoint } from '../models';
import { CHART_LAYOUT, ChartSize, SERIES_COLOR, fmtInt, hostWidth, maxBar, niceMax, ticks } from './chart-math';
import {
  Column, SeriesFocus, VALUES_PER_POINT, averageOf, buildColumns, bucketWord, legendItems, note, tipSpot,
} from './column-model';
import { isMouse, tweenSeries } from './motion';

export type { SeriesFocus } from './column-model';

const MARK_PAD = 4; // the previous-period marker overhangs the column by this much on each side
const AVG_ROOM = 58; // right margin that holds the 'Avg N' label

let nextId = 0;

/**
 * Stacked issue/enquiry columns with a previous-period marker, dashed average and visibly partial buckets.
 * Values tween between periods; the entrance replays only when the number of buckets changes.
 * Mouse: hover shows a tooltip, click picks. Touch: a tap selects a column and pins a readout with an
 * explicit Zoom in button (a second tap on the same column zooms too); press and drag scrubs.
 */
@Component({
  selector: 'tk-column-chart',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet],
  providers: [provideIcons({ lucideZoomIn, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:pointerdown)': 'onDocumentPointer($event)' },
  template: `
    @if (columns().length) {
      <figure [class.present]="size() === 'present'" [attr.data-focus]="focus()" [class.selecting]="pinned() !== null">
        @if (legend().length > 1) {
          <ul class="legend" aria-hidden="true">
            @for (l of legend(); track l.label) {
              <li (pointerenter)="legendFocus.set(l.focus)" (pointerleave)="legendFocus.set(null)"><span [class]="'key ' + l.kind" [style.--k]="l.color"></span>{{ l.label }}</li>
            }
          </ul>
        }
        <div class="wrap">
          <svg [attr.viewBox]="'0 0 ' + width() + ' ' + height()" [attr.height]="height()" [attr.font-size]="layout().font"
            role="group" [attr.aria-label]="label()" (pointerdown)="onPointerDown($event)" (pointermove)="onScrub($event)"
            (pointerup)="scrubbing = false" (pointercancel)="scrubbing = false">
            <defs>
              <pattern [id]="hatchId" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)">
                <rect width="6" height="6" class="hatch-bg" /><line x1="0" y1="0" x2="0" y2="6" class="hatch-line" />
              </pattern>
            </defs>
            @for (t of axis(); track t.v) {
              <line class="grid" [attr.x1]="layout().left" [attr.x2]="plotRight()" [attr.y1]="t.y" [attr.y2]="t.y" />
              <text class="tick" [attr.x]="layout().left - 6" [attr.y]="t.y" text-anchor="end" dominant-baseline="middle">{{ t.label }}</text>
            }
            @for (c of columns(); track c.track; let i = $index) {
              <g class="col" role="button" [attr.tabindex]="rove() === i ? 0 : -1" [class.on]="active() === i || pinned() === i"
                [class.partial]="c.point.partial" [attr.aria-label]="c.aria" [style.--i]="i"
                (click)="onClick(i, c.point)" (keydown)="onKey($event, i, c.point)"
                (focus)="onFocus(i)" (blur)="setHover(null)" (pointerenter)="onEnter($event, i)" (pointerleave)="onLeave($event)">
                <rect class="hit" [attr.x]="c.x" [attr.y]="layout().top" [attr.width]="c.bandW" [attr.height]="plotH()" />
                @if (c.point.gap) {
                  <rect class="gap" [attr.x]="c.x + 1" [attr.y]="layout().top" [attr.width]="c.bandW - 2" [attr.height]="plotH()" [attr.fill]="hatchUrl" />
                }
                <g class="bar">
                  @for (s of c.segs; track $index) {<path [class]="'seg ' + s.kind" [attr.d]="s.d" [attr.fill]="s.fill" />}
                </g>
                @if (c.point.partial) {
                  @if (c.segs.length) {<path class="edge" [attr.d]="c.outline" />}
                  @else {<rect class="edge pending" [attr.x]="c.barX" [attr.y]="baseY() - 14" [attr.width]="c.barW" height="14" rx="3" />}
                }
                @if (c.prevY !== null) {
                  <line class="prev" [attr.x1]="c.barX - markPad" [attr.x2]="c.barX + c.barW + markPad" [attr.y1]="c.prevY" [attr.y2]="c.prevY" />
                }
                @if (c.showLabel) {
                  <text class="xl" [attr.x]="c.cx" [attr.y]="height() - layout().bottom / 2 + 2" text-anchor="middle" dominant-baseline="middle">{{ c.point.label }}</text>
                }
              </g>
            }
            @if (average(); as a) {
              <g class="avg-g">
                <line class="avg" [attr.x1]="layout().left" [attr.x2]="plotRight()" [attr.y1]="a.y" [attr.y2]="a.y" stroke-dasharray="5 4" />
                <text class="avg-label" [attr.x]="plotRight() + 6" [attr.y]="a.y" dominant-baseline="middle">Avg {{ a.label }}</text>
              </g>
            }
            @if (peak(); as p) {<text class="peak" [attr.x]="p.cx" [attr.y]="p.top - 6" text-anchor="middle">{{ fmt(p.shown) }}</text>}
            <line class="base" [attr.x1]="layout().left" [attr.x2]="plotRight()" [attr.y1]="baseY()" [attr.y2]="baseY()" />
          </svg>
          @if (tip(); as t) {
            <div [class]="'tip ' + t.spot.place" [class.on]="active() !== null" [style.left.%]="(t.spot.x / width()) * 100"
              [style.top.%]="(t.spot.y / height()) * 100" aria-hidden="true">
              <ng-container [ngTemplateOutlet]="detail" [ngTemplateOutletContext]="{ $implicit: t.col.point }" />
            </div>
          }
        </div>
        @if (pinnedCol(); as c) {
          <div class="readout" role="status">
            <div class="lines"><ng-container [ngTemplateOutlet]="detail" [ngTemplateOutletContext]="{ $implicit: c.point }" /></div>
            @if (canPick) {
              <button type="button" class="btn btn-sm zoom" (click)="pickPinned()"><ng-icon name="lucideZoomIn" size="15" />{{ pickLabel() }}</button>
            }
            <button type="button" class="clear" aria-label="Clear selection" (click)="clearPin()"><ng-icon name="lucideX" size="15" /></button>
          </div>
        }
        <ng-template #detail let-p>
          <span class="head"><strong>{{ fmt(p.total) }}</strong> <span class="muted">tickets, {{ p.label }}</span></span>
          @if (stacked()) {
            <span class="tl"><i [style.background]="issueColor"></i><b>{{ fmt(p.issues) }}</b> issues</span>
            <span class="tl"><i [style.background]="enquiryColor"></i><b>{{ fmt(p.enquiries) }}</b> enquiries</span>
          }
          @if (hasPrev() && p.prev !== null) {<span class="tl"><i class="ghost"></i><b>{{ fmt(p.prev) }}</b> previous period</span>}
          @if (p.partial || p.gap) {<span class="muted">{{ p.gap ? 'Data gap' : 'Partial ' + bucket() + ', not complete' }}</span>}
        </ng-template>
        <div class="sr-only">
          <table>
            <caption>{{ label() }}</caption>
            <thead><tr><th scope="col">Period</th><th scope="col">Tickets</th><th scope="col">Issues</th><th scope="col">Enquiries</th>
              @if (showPrev()) {<th scope="col">Previous period</th>}<th scope="col">Note</th></tr></thead>
            <tbody>
              @for (c of columns(); track c.track) {
                <tr><th scope="row">{{ c.point.label }}</th><td>{{ c.point.total }}</td><td>{{ c.point.issues }}</td><td>{{ c.point.enquiries }}</td>
                  @if (showPrev()) {<td>{{ c.point.prev ?? '' }}</td>}<td>{{ note(c.point) }}</td></tr>
              }
            </tbody>
          </table>
        </div>
      </figure>
    }
  `,
  styles: `
    :host { display: block; min-width: 0; }
    figure { margin: 0; }
    .wrap { position: relative; }
    svg { display: block; width: 100%; overflow: visible; touch-action: pan-y; -webkit-user-select: none; user-select: none; }
    .grid { stroke: var(--c-grid, var(--line)); stroke-width: 1; }
    .base { stroke: var(--line-strong); stroke-width: 1; }
    .tick, .xl, .avg-label { fill: var(--ink-3); font-family: var(--font-mono); }
    .avg-label { paint-order: stroke; stroke: var(--card); stroke-width: 4px; stroke-linejoin: round; }
    .peak { fill: var(--ink-2); font-family: var(--font-mono); font-weight: 600; }
    .hit { fill: transparent; }
    .col { cursor: pointer; outline: none; }
    .col:focus-visible .hit { stroke: var(--duty); stroke-width: 2; }
    .col.on .hit { fill: var(--line-soft); }
    .col.on .seg { filter: brightness(1.18); }
    .selecting .col:not(.on) .bar, .selecting .col:not(.on) .prev { opacity: 0.45; }
    .seg, .prev, .bar { transition: opacity var(--dur-1) var(--ease-out), filter var(--dur-1) var(--ease-out); }
    [data-focus='issue'] .seg.enquiry, [data-focus='enquiry'] .seg.issue, [data-focus] .prev { opacity: 0.3; }
    .partial .seg { fill-opacity: 0.38; }
    .edge { fill: none; stroke: var(--ink-2); stroke-width: 1.5; stroke-dasharray: 3 3; pointer-events: none; }
    .prev { stroke: var(--ink-2); stroke-width: 2; stroke-linecap: round; pointer-events: none; }
    .hatch-bg { fill: var(--c-hatch-bg, transparent); }
    .hatch-line { stroke: var(--c-hatch, var(--ink-3)); stroke-width: 2; }
    .gap { pointer-events: none; }
    .avg { stroke: var(--ink-3); stroke-width: 1.5; pointer-events: none; }
    .legend { display: flex; flex-wrap: wrap; gap: 6px var(--s3); margin: 0 0 var(--s2); padding: 0; list-style: none; color: var(--ink-2); font-size: 12px; }
    .legend li { display: inline-flex; align-items: center; gap: 6px; cursor: default; }
    .key { display: inline-block; width: 10px; height: 10px; border-radius: 2px; }
    .key.swatch { background: var(--k); }
    .key.marker { height: 0; width: 14px; border-radius: 1px; border-top: 2px solid var(--k); }
    .key.dash { height: 0; width: 16px; border-radius: 0; border-top: 2px dashed var(--k); }
    .key.partial { border: 1.5px dashed var(--k); background: color-mix(in oklab, var(--c-issue) 38%, transparent); }
    .tip {
      position: absolute; z-index: 5; pointer-events: none; opacity: 0;
      display: flex; flex-direction: column; gap: 2px; min-width: 150px; padding: 8px 10px;
      background: var(--popover); border: 1px solid var(--line-strong); border-radius: var(--r1);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); font-size: 12px; color: var(--ink-2); white-space: nowrap;
      --tx: -50%; --ty: calc(-100% - 10px); transform: translate(var(--tx), calc(var(--ty) + 4px));
      transition: opacity var(--dur-1) var(--ease-in-out), transform var(--dur-1) var(--ease-out), left var(--dur-1) var(--ease-out), top var(--dur-1) var(--ease-out);
    }
    .tip.on { opacity: 1; transform: translate(var(--tx), var(--ty)); transition-timing-function: var(--ease-out); }
    .tip.start { --tx: -12px; }
    .tip.end { --tx: calc(-100% + 12px); }
    .tip.side-r { --tx: 0px; --ty: 0px; }
    .tip.side-l { --tx: -100%; --ty: 0px; }
    .head strong, .tip strong { color: var(--ink); font-family: var(--font-mono); font-size: 16px; }
    .tl { display: flex; align-items: center; gap: 6px; }
    .tl i { display: inline-block; width: 12px; height: 2px; }
    .tl i.ghost { background: var(--ink-2); }
    .tl b { color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .muted { color: var(--ink-3); }
    .head .muted { margin-left: 4px; }
    .readout {
      display: flex; align-items: center; gap: var(--s2); margin-top: var(--s2); padding: 10px 12px;
      border: 1px solid var(--line); border-radius: var(--r2); background: var(--raise); font-size: 13px; color: var(--ink-2);
      animation: readout-in var(--dur-2) var(--ease-out) backwards;
    }
    .readout .lines { flex: 1 1 auto; min-width: 0; display: flex; flex-wrap: wrap; gap: 2px 12px; align-items: baseline; }
    .readout .head { flex-basis: 100%; }
    .zoom { flex: none; gap: 6px; min-height: 44px; }
    .clear { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; margin: -6px -8px -6px 0;
      border: 0; border-radius: 50%; background: transparent; color: var(--ink-3); cursor: pointer;
      transition: color var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out); }
    .clear ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .clear:active { transform: scale(0.94); }
    @media (hover: hover) { .clear:hover { color: var(--ink); } .clear:hover ng-icon { transform: scale(1.1); } }
    @keyframes readout-in { from { opacity: 0; transform: translateY(-4px); } }
    .present .legend, .present .tip { font-size: 16px; }
    .present .tip strong { font-size: 22px; }
    @media (prefers-reduced-motion: no-preference) {
      .bar { transform-box: fill-box; transform-origin: bottom; animation: grow var(--dur-3) var(--ease-out) backwards;
        animation-delay: calc(min(var(--i, 0), 12) * 30ms); }
      .prev { animation: fade var(--dur-2) var(--ease-out) var(--dur-2) backwards; }
      .avg-g { animation: fade var(--dur-2) var(--ease-out) var(--dur-3) backwards; }
      .peak { animation: fade var(--dur-2) var(--ease-out) calc(var(--dur-3) + var(--dur-1)) backwards; }
    }
    @media (prefers-reduced-motion: reduce) { .tip { transition: opacity var(--dur-1) linear; } }
    @keyframes grow { from { transform: scaleY(0); } }
    @keyframes fade { from { opacity: 0; } }
    .sr-only { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class ColumnChartComponent {
  readonly points = input.required<SeriesPoint[]>();
  readonly stacked = input(true);
  readonly showPrev = input(true);
  readonly showAverage = input(true);
  readonly height = input(220);
  readonly size = input<ChartSize>('compact');
  readonly label = input.required<string>();
  /** Series another control points at (e.g. hovering the Issues tile): the other series recede. */
  readonly focusSeries = input<SeriesFocus>(null);
  /** Text of the explicit drill button in the touch readout. */
  readonly pickLabel = input('Zoom in');

  /** Emits the picked bucket; on touch only from the readout button or a second tap. */
  readonly pick = output<SeriesPoint>();
  /** The bucket under the pointer, keyboard focus or touch selection (null when none), for cross-highlighting. */
  readonly activeChange = output<SeriesPoint | null>();

  protected readonly width = hostWidth(640);
  protected readonly active = signal<number | null>(null);
  protected readonly pinned = signal<number | null>(null);
  protected readonly legendFocus = signal<SeriesFocus>(null);
  protected readonly hatchId = `tk-col-hatch-${nextId++}`;
  protected readonly hatchUrl = `url(#${this.hatchId})`;
  protected readonly issueColor = SERIES_COLOR.issue;
  protected readonly enquiryColor = SERIES_COLOR.enquiry;
  protected readonly markPad = MARK_PAD;
  protected readonly fmt = fmtInt;
  protected readonly note = note;
  protected scrubbing = false;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private lastPointer = 'mouse';
  /** Last hovered column: the tooltip stays mounted on it while it fades out. */
  private readonly lastTip = signal<number | null>(null);
  private readonly roveIndex = signal(-1);

  protected readonly focus = computed<SeriesFocus>(() => this.legendFocus() ?? this.focusSeries());
  protected readonly hasPrev = computed(() => this.showPrev() && this.points().some((p) => p.prev !== null));
  private readonly averageValue = computed(() => (this.showAverage() ? averageOf(this.points()) : null));
  protected readonly layout = computed(() => {
    const base = CHART_LAYOUT[this.size()];
    return this.averageValue() !== null ? { ...base, right: Math.max(base.right, AVG_ROOM) } : base;
  });
  protected readonly baseY = computed(() => this.height() - this.layout().bottom);
  protected readonly plotH = computed(() => Math.max(0, this.baseY() - this.layout().top));
  protected readonly plotRight = computed(() => this.width() - this.layout().right);
  private readonly plotW = computed(() => Math.max(0, this.plotRight() - this.layout().left));
  protected readonly bucket = computed(() => bucketWord(this.points()));

  private readonly targetMax = computed(() => {
    const prevs = this.hasPrev() ? this.points().map((p) => p.prev ?? 0) : [];
    return niceMax(Math.max(0, ...this.points().map((p) => p.total), ...prevs));
  });
  /** Every drawn number plus the axis max, tweened together when the period steps. */
  private readonly tweened = tweenSeries(
    computed(() => [...this.points().flatMap((p) => [p.total, p.issues, p.enquiries, p.prev ?? 0]), this.targetMax()]),
  );
  private readonly max = computed(() => this.tweened().at(-1) || this.targetMax());

  protected readonly axis = computed(() => ticks(this.targetMax()).map((v) => ({ v, y: this.y(v), label: fmtInt(v) })));

  protected readonly columns = computed<Column[]>(() =>
    buildColumns(this.points(), this.tweened().length === this.points().length * VALUES_PER_POINT + 1 ? this.tweened() : this.raw(), {
      layout: this.layout(), width: this.width(), baseY: this.baseY(), plotH: this.plotH(), plotW: this.plotW(),
      max: this.max(), maxBar: maxBar(this.size()), stacked: this.stacked(), hasPrev: this.hasPrev(), showPrev: this.showPrev(),
    }),
  );

  protected readonly average = computed(() => {
    const value = this.averageValue();
    return value === null ? null : { y: this.y(value), label: fmtInt(value) };
  });
  /** The tallest column carries the only direct value label. */
  protected readonly peak = computed(() =>
    this.columns().reduce<Column | null>((b, c) => (c.point.total > (b?.point.total ?? 0) ? c : b), null),
  );
  protected readonly legend = computed(() => legendItems(this.points(), this.stacked(), this.hasPrev(), this.average() !== null));

  /** Mouse and keyboard tooltip; touch uses the pinned readout instead. */
  protected readonly tip = computed(() => {
    const i = this.active() ?? this.lastTip();
    const col = i === null || this.pinned() !== null ? null : this.columns()[i];
    return col ? { col, spot: tipSpot(col, this.width(), this.layout().top, this.plotH()) } : null;
  });
  protected readonly pinnedCol = computed(() => {
    const i = this.pinned();
    return i === null ? null : (this.columns()[i] ?? null);
  });
  /** The one column in the tab order: the last one focused, else the latest bucket. */
  protected readonly rove = computed(() => {
    const last = this.columns().length - 1;
    const i = this.roveIndex();
    return i < 0 || i > last ? Math.max(0, last) : i;
  });

  /**
   * Whether (pick) is bound, so the touch readout only offers Zoom in when it does something. Reads the
   * emitter's listener list; if Angular ever hides it, the button simply always shows.
   */
  protected get canPick(): boolean {
    const listeners = (this.pick as unknown as { listeners?: unknown[] | null }).listeners;
    return listeners === undefined || !!listeners?.length;
  }

  protected onPointerDown(event: PointerEvent): void {
    this.lastPointer = isMouse(event) ? 'mouse' : event.pointerType;
    this.scrubbing = !isMouse(event);
  }

  /** Press and drag on touch moves the selection across columns. */
  protected onScrub(event: PointerEvent): void {
    if (!this.scrubbing || isMouse(event) || this.pinned() === null) return;
    const box = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
    const n = this.columns().length;
    const band = n ? this.plotW() / n : 0;
    if (!band || !box.width) return;
    const vx = ((event.clientX - box.left) * this.width()) / box.width;
    const i = Math.max(0, Math.min(n - 1, Math.floor((vx - this.layout().left) / band)));
    if (i !== this.pinned()) this.select(i);
  }

  protected onEnter(event: PointerEvent, i: number): void {
    if (isMouse(event)) this.setHover(i);
  }

  protected onLeave(event: PointerEvent): void {
    if (isMouse(event)) this.setHover(null);
  }

  protected onFocus(i: number): void {
    this.roveIndex.set(i);
    if (this.lastPointer === 'mouse' || this.lastPointer === 'keyboard') this.setHover(i);
  }

  protected onClick(i: number, point: SeriesPoint): void {
    if (this.lastPointer === 'mouse' || this.lastPointer === 'keyboard') this.pick.emit(point);
    else if (this.pinned() === i && this.canPick) this.pickPinned();
    else this.select(i);
  }

  protected pickPinned(): void {
    const c = this.pinnedCol();
    if (!c) return;
    this.clearPin();
    this.pick.emit(c.point);
  }

  protected clearPin(): void {
    this.pinned.set(null);
    this.activeChange.emit(null);
  }

  protected onKey(event: KeyboardEvent, i: number, point: SeriesPoint): void {
    this.lastPointer = 'keyboard';
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.pick.emit(point);
      return;
    }
    const last = this.columns().length - 1;
    const moves: Record<string, number> = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: last };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(last, moves[event.key]));
    this.roveIndex.set(next);
    this.host.nativeElement.querySelectorAll<SVGGElement>('g.col')[next]?.focus();
  }

  protected onDocumentPointer(event: PointerEvent): void {
    if (this.pinned() !== null && !this.host.nativeElement.contains(event.target as Node)) this.clearPin();
  }

  protected setHover(i: number | null): void {
    if (i !== null) this.lastTip.set(i);
    this.active.set(i);
    this.activeChange.emit(i === null ? null : (this.points()[i] ?? null));
  }

  private select(i: number): void {
    this.active.set(null);
    this.pinned.set(i);
    this.activeChange.emit(this.points()[i] ?? null);
  }

  private raw(): number[] {
    return [...this.points().flatMap((p) => [p.total, p.issues, p.enquiries, p.prev ?? 0]), this.targetMax()];
  }

  private y(value: number): number {
    return this.baseY() - (value / (this.max() || 1)) * this.plotH();
  }
}
