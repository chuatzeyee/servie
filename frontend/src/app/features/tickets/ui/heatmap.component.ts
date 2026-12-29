import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { Heatmap } from '../models';
import { ChartSize, fmtInt, hostWidth } from './chart-math';
import { isMouse } from './motion';
import {
  DAYS, HOURS_PER_DAY, MOVES, MOVES_T, Pos, STEPS, fill, pad2, peakOf, rampCap, slot, stepOf, tickets,
} from './heatmap-model';

interface Cell extends Pos {
  value: number;
  step: number;
  aria: string;
  row: number; // grid placement (1-based), already transposed when needed
  col: number;
}

interface Label {
  key: string;
  text: string;
  kind: 'day' | 'hour';
  index: number; // day or hour it names
  row: number;
  col: number;
}

interface Other {
  day: number;
  value: number;
  aria: string;
  row: number;
  col: number;
}

/** Tooltip anchor in px relative to the grid. */
interface Tip extends Pos {
  x: number;
  y: number;
  edge: 'start' | 'mid' | 'end';
  below: boolean;
}

/** Below this host width the grid turns: hours run down, the seven days across. */
const TRANSPOSE_PX = 480;

/**
 * Weekday x hour heatmap with a 5-step orange ramp (topped at the 95th percentile so one outlier hour
 * cannot flatten it); hours outside the window fold into "Other". Mouse and keyboard get a tooltip;
 * a tap selects a cell and the caption reads it out instead of a tip under the finger.
 */
@Component({
  selector: 'tk-heatmap',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <figure [class.present]="size() === 'present'" [class.turned]="turned()" [class.dimming]="highlightDay() !== null">
      <div class="grid" role="group" [attr.aria-label]="gridLabel()" [style.grid-template-columns]="template().cols"
        [style.grid-template-rows]="template().rows" (pointerleave)="hide()">
        @for (l of labels(); track l.key) {
          <span [class]="l.kind" [class.lit]="isLit(l)" [style.grid-row]="l.row" [style.grid-column]="l.col">{{ l.text }}</span>
        }
        <span class="hour other-head" [title]="outsideLabel()" [style.grid-row]="otherHead().row" [style.grid-column]="otherHead().col">Other</span>
        @for (c of cells(); track c.day * 100 + c.hour) {
          <span class="cell" role="img" [attr.data-day]="c.day" [attr.data-hour]="c.hour" [attr.data-step]="c.step"
            [attr.tabindex]="c.day === rove()?.day && c.hour === rove()?.hour ? 0 : -1"
            [class.busiest]="c.day === peak()?.day && c.hour === peak()?.hour"
            [class.on]="isOn(c)" [class.away]="highlightDay() !== null && c.day !== highlightDay()"
            [style.background]="fillOf(c.step)" [attr.aria-label]="c.aria" [style.grid-row]="c.row" [style.grid-column]="c.col"
            [style.--d]="(c.row + c.col) * 12 + 'ms'"
            (focus)="show(c, $event)" (blur)="hide()" (pointerenter)="onEnter(c, $event)" (pointerdown)="onDown(c, $event)"
            (keydown)="onKey($event, c)"></span>
        }
        @for (o of others(); track o.day) {
          <span class="other" role="img" [attr.data-day]="o.day" [attr.aria-label]="o.aria" [title]="o.aria"
            [style.grid-row]="o.row" [style.grid-column]="o.col">{{ fmt(o.value) }}</span>
        }
        @if (tip(); as t) {
          <div [class]="'tip ' + t.edge" [class.below]="t.below" [style.left.px]="t.x" [style.top.px]="t.y" aria-hidden="true">
            <strong>{{ fmt(valueAt(t)) }}</strong> <span class="muted">{{ valueAt(t) === 1 ? 'ticket' : 'tickets' }}, {{ dayName(t.day) }} {{ slotLabel(t.hour) }}</span>
          </div>
        }
      </div>
      <figcaption>
        <span class="caption" aria-live="polite">
          @for (text of [caption()]; track text) {<span class="caption-text">{{ text }}</span>}
        </span>
        <span class="ramp" aria-hidden="true">
          <span>0</span>
          @for (s of steps; track s) {<span class="swatch" [style.background]="fillOf(s)"></span>}
          <span>{{ rampLabel() }}</span>
        </span>
      </figcaption>
      <div class="sr-only">
        <table>
          <caption>Tickets by weekday and hour</caption>
          <thead>
            <tr><th scope="col">Day</th>@for (h of hours(); track h) {<th scope="col">{{ slotLabel(h) }}</th>}<th scope="col">{{ outsideLabel() }}</th></tr>
          </thead>
          <tbody>
            @for (d of tableRows(); track d.day) {
              <tr><th scope="row">{{ d.name }}</th>@for (v of d.values; track $index) {<td>{{ v }}</td>}<td>{{ d.other }}</td></tr>
            }
          </tbody>
        </table>
      </div>
    </figure>
  `,
  styles: `
    /* fills whatever height its card is stretched to, so the When card never ends in dead space */
    :host { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }
    figure { position: relative; flex: 1 1 auto; display: flex; flex-direction: column; margin: 0; }
    .grid { position: relative; flex: 1 1 auto; display: grid; gap: 2px; align-items: stretch; }
    .hour { align-self: end; color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; text-align: center; transition: color var(--dur-1) var(--ease-out); }
    .other-head { padding-left: 6px; }
    .day { align-self: center; padding-right: 8px; color: var(--ink-2); font-size: 12px; transition: color var(--dur-1) var(--ease-out); }
    .lit { color: var(--ink); font-weight: 600; }
    .cell { min-height: 24px; border-radius: 3px; cursor: default; outline: none; transition: filter var(--dur-1) var(--ease-out), opacity var(--dur-1) var(--ease-out), background-color var(--dur-3) var(--ease-out); }
    .cell.busiest { box-shadow: inset 0 0 0 2px var(--ink), 0 0 0 1px var(--void); }
    .cell.on { filter: brightness(1.2); outline: 1.5px solid var(--ink-2); outline-offset: -1.5px; }
    .cell.away { opacity: 0.4; }
    .cell:focus-visible { position: relative; z-index: 1; outline: 2px solid var(--duty); outline-offset: 1px; }
    .tip {
      position: absolute; z-index: 5; pointer-events: none;
      display: flex; flex-direction: column; gap: 2px; padding: 6px 10px; white-space: nowrap;
      background: var(--popover); border: 1px solid var(--line-strong); border-radius: var(--r1);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35); color: var(--ink-2); font-size: 12px;
      --tx: -50%; --ty: calc(-100% - 8px); transform: translate(var(--tx), var(--ty));
      transition: left var(--dur-1) var(--ease-out), top var(--dur-1) var(--ease-out);
      animation: tip-in var(--dur-1) var(--ease-out) backwards;
    }
    .tip.below { --ty: 8px; }
    .tip.start { --tx: -12px; }
    .tip.end { --tx: calc(-100% + 12px); }
    @keyframes tip-in { from { opacity: 0; } }
    .tip strong { color: var(--ink); font-family: var(--font-mono); font-size: 16px; }
    .muted { color: var(--ink-3); }
    .other {
      display: flex; align-items: center; justify-content: flex-end; margin-left: 6px; padding: 0 6px;
      border-left: 1px solid var(--line); color: var(--ink-2);
      font-family: var(--font-mono); font-size: 12px; font-variant-numeric: tabular-nums;
    }
    figcaption {
      display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--s2);
      margin-top: var(--s3); color: var(--ink-2); font-size: var(--t-small, 13px);
    }
    .caption { display: grid; min-height: 1.4em; }
    .caption-text { grid-area: 1 / 1; animation: swap var(--dur-1) var(--ease-out) backwards; }
    @keyframes swap { from { opacity: 0; transform: translateY(3px); } }
    .ramp { display: inline-flex; align-items: center; gap: 2px; color: var(--ink-3); font-family: var(--font-mono); font-size: 12px; }
    .ramp > span:first-child { margin-right: 4px; }
    .ramp > span:last-child { margin-left: 4px; }
    .swatch { width: 18px; height: 10px; border-radius: 2px; }
    /* turned (narrow): hours down, days across, roomier cells */
    .turned .day { align-self: end; padding: 0 0 4px; text-align: center; }
    .turned .hour { align-self: center; padding-right: 8px; text-align: right; }
    .turned .other-head { padding: 6px 8px 0 0; align-self: center; }
    .turned .cell { min-height: 28px; }
    .turned .other { margin: 6px 0 0; padding: 0; justify-content: center; border-left: 0; border-top: 1px solid var(--line); }
    .present .hour, .present .ramp { font-size: 15px; }
    .present .day, .present .other, .present figcaption { font-size: 18px; }
    .present .grid { flex: none; }
    .present .cell, .present .other { height: 40px; }
    .present .tip { font-size: 16px; }
    .present .tip strong { font-size: 22px; }
    @media (hover: hover) { .cell:hover { filter: brightness(1.2); outline: 1.5px solid var(--ink-2); outline-offset: -1.5px; } }
    @media (prefers-reduced-motion: no-preference) { .cell { animation: cell-in var(--dur-3) var(--ease-out) backwards; animation-delay: var(--d, 0ms); } }
    @media (prefers-reduced-motion: reduce) { .tip { transition: none; } }
    @keyframes cell-in { from { opacity: 0; } }
    .sr-only { position: absolute; top: 0; left: 0; width: 1px; height: 1px; margin: -1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
  `,
})
export class HeatmapComponent {
  readonly heatmap = input.required<Heatmap>();
  readonly fromHour = input(7);
  readonly toHour = input(19);
  readonly size = input<ChartSize>('compact');
  /** Weekday (0 = Mon) another chart points at: the other days recede. */
  readonly highlightDay = input<number | null>(null);

  protected readonly steps = Array.from({ length: STEPS }, (_, i) => i + 1);
  protected readonly fmt = fmtInt;
  protected readonly slotLabel = slot;
  protected readonly fillOf = fill;

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly width = hostWidth(640);
  /** Roving-tabindex cursor; null until the user moves, then the last focused cell. */
  private readonly cursor = signal<Pos | null>(null);
  protected readonly tip = signal<Tip | null>(null);
  /** Touch selection read out in the caption. */
  private readonly picked = signal<Pos | null>(null);

  protected readonly turned = computed(() => this.size() !== 'present' && this.width() < TRANSPOSE_PX);
  protected readonly gridLabel = computed(
    () => `Tickets by weekday and hour. Use the arrow keys to move between cells.${this.turned() ? ' Hours run down, days across.' : ''}`,
  );

  protected readonly hours = computed(() => {
    const from = Math.max(0, Math.min(HOURS_PER_DAY, this.fromHour()));
    const to = Math.max(from, Math.min(HOURS_PER_DAY, this.toHour()));
    return Array.from({ length: to - from }, (_, i) => from + i);
  });

  protected readonly template = computed(() => {
    const n = this.hours().length;
    if (this.turned()) return { cols: 'auto repeat(7, minmax(0, 1fr))', rows: `auto repeat(${n}, minmax(28px, 1fr)) auto` };
    const rows = this.size() === 'present' ? 'auto' : 'auto repeat(7, minmax(24px, 1fr))';
    return { cols: `auto repeat(${n}, minmax(14px, 1fr)) auto`, rows };
  });
  protected readonly outsideLabel = computed(() => `outside ${pad2(this.hours()[0] ?? 0)}:00-${pad2((this.hours().at(-1) ?? -1) + 1)}:00`);

  private readonly values = computed(() =>
    DAYS.map((_, d) => Array.from({ length: HOURS_PER_DAY }, (_, h) => Math.max(0, this.heatmap().cells[d]?.[h] ?? 0))),
  );
  private readonly inWindow = computed(() => {
    const hours = this.hours();
    return this.values().flatMap((day) => hours.map((h) => day[h]));
  });
  private readonly rampMax = computed(() => Math.max(0, ...this.inWindow()));
  private readonly cap = computed(() => rampCap(this.inWindow()));
  protected readonly rampLabel = computed(() => `${fmtInt(this.cap())}${this.cap() < this.rampMax() ? '+' : ''}`);

  /** Grid position of (row-in-normal, col-in-normal), swapped when turned. */
  private place(r: number, c: number): { row: number; col: number } {
    return this.turned() ? { row: c, col: r } : { row: r, col: c };
  }

  protected readonly labels = computed<Label[]>(() => [
    ...this.hours().map((h, i) => ({ key: `h${h}`, text: pad2(h), kind: 'hour' as const, index: h, ...this.place(1, i + 2) })),
    ...DAYS.map((name, d) => ({ key: `d${d}`, text: name, kind: 'day' as const, index: d, ...this.place(d + 2, 1) })),
  ]);
  protected readonly otherHead = computed(() => this.place(1, this.hours().length + 2));

  protected readonly cells = computed<Cell[]>(() => {
    const cap = this.cap();
    return this.values().flatMap((day, d) =>
      this.hours().map((h, i) => ({
        day: d, hour: h, value: day[h], step: stepOf(day[h], cap),
        aria: `${DAYS[d]} ${slot(h)}: ${tickets(day[h])}`,
        ...this.place(d + 2, i + 2),
      })),
    );
  });

  protected readonly others = computed<Other[]>(() => {
    const inWindow = new Set(this.hours());
    const col = this.hours().length + 2;
    return this.values().map((day, d) => {
      const value = day.reduce((s, v, h) => (inWindow.has(h) ? s : s + v), 0);
      return { day: d, value, aria: `${DAYS[d]} ${this.outsideLabel()}: ${tickets(value)}`, ...this.place(d + 2, col) };
    });
  });

  protected readonly tableRows = computed(() =>
    this.values().map((day, d) => ({
      day: d, name: DAYS[d], values: this.hours().map((h) => day[h]), other: this.others()[d]?.value ?? 0,
    })),
  );

  protected readonly peak = computed(() => peakOf(this.values()));

  /** Caption for the busiest slot, e.g. 'Mon 09:00-10:00, 300 tickets'; '' when there are no tickets. */
  readonly busiest = computed(() => {
    const peak = this.peak();
    return peak ? `${DAYS[peak.day]} ${slot(peak.hour)}, ${tickets(peak.value)}` : '';
  });

  protected readonly caption = computed(() => {
    const p = this.picked();
    if (p) return `${DAYS[p.day]} ${slot(p.hour)}: ${tickets(this.valueAt(p))}`;
    return this.busiest() ? `Busiest hour: ${this.busiest()}` : 'No tickets in this period';
  });

  /** The one cell in the tab order: the last focused cell, else the busiest in-window cell, else the first. */
  protected readonly rove = computed<Pos | null>(() => {
    const hours = this.hours();
    if (!hours.length) return null;
    const inWindow = (p: Pos | null): p is Pos => !!p && hours.includes(p.hour);
    const cursor = this.cursor();
    if (inWindow(cursor)) return cursor;
    const peak = this.peak();
    return inWindow(peak) ? { day: peak.day, hour: peak.hour } : { day: 0, hour: hours[0] };
  });

  protected valueAt(p: Pos): number {
    return this.values()[p.day]?.[p.hour] ?? 0;
  }

  protected dayName(day: number): string {
    return DAYS[day] ?? '';
  }

  protected isOn(c: Pos): boolean {
    const at = this.tip() ?? this.picked();
    return !!at && at.day === c.day && at.hour === c.hour;
  }

  protected isLit(l: Label): boolean {
    const at = this.tip() ?? this.picked();
    if (l.kind === 'day') return (at?.day ?? this.highlightDay()) === l.index;
    return at?.hour === l.index;
  }

  protected onEnter(c: Cell, event: PointerEvent): void {
    if (isMouse(event)) this.show(c, event);
  }

  /** Touch: select the cell and read it in the caption; a second tap clears. */
  protected onDown(c: Cell, event: PointerEvent): void {
    if (isMouse(event)) return;
    const p = this.picked();
    this.picked.set(p && p.day === c.day && p.hour === c.hour ? null : { day: c.day, hour: c.hour });
  }

  protected show(c: Pos, event: Event): void {
    if (this.picked() && event.type === 'focus') return;
    const cell = event.target as HTMLElement;
    const gridWidth = cell.parentElement?.clientWidth ?? 0;
    const x = cell.offsetLeft + cell.offsetWidth / 2;
    const edge = x < gridWidth * 0.15 ? 'start' : x > gridWidth * 0.85 ? 'end' : 'mid';
    // first two rows put the tip under the cell so it never covers the hour labels
    const firstRows = this.turned() ? this.hours().indexOf(c.hour) < 2 : c.day < 2;
    if (event.type === 'focus') this.cursor.set({ day: c.day, hour: c.hour });
    this.tip.set({ day: c.day, hour: c.hour, x, y: firstRows ? cell.offsetTop + cell.offsetHeight : cell.offsetTop, edge, below: firstRows });
  }

  protected hide(): void {
    this.tip.set(null);
  }

  protected onKey(event: KeyboardEvent, c: Pos): void {
    const move = (this.turned() ? MOVES_T : MOVES)[event.key];
    const hours = this.hours();
    if (!move || !hours.length) return;
    event.preventDefault();
    const next = move({ day: c.day, hour: c.hour }, hours[0], hours[hours.length - 1]);
    this.cursor.set(next);
    const sel = `.cell[data-day="${next.day}"][data-hour="${next.hour}"]`;
    this.host.nativeElement.querySelector<HTMLElement>(sel)?.focus();
  }
}
