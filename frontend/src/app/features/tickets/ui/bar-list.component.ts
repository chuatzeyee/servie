import {
  ChangeDetectionStrategy, Component, ElementRef, Injector, afterNextRender, computed, effect, inject, input, output,
  untracked,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideListFilter } from '@ng-icons/lucide';
import { CountUpDirective, formatCount } from '../../../core/count-up.directive';
import { RankRow } from '../models';
import { ChartSize, SERIES_COLOR, fmt1, fmtInt, hostWidth } from './chart-math';
import { DeltaChipComponent, GoodWhen, signed } from './delta-chip.component';

interface ShownRow {
  row: RankRow;
  rank: number;
  widthPct: number; // bar length relative to the largest shown row
  split: boolean; // draw issue/enquiry segments
  compared: boolean; // has a comparison figure (or is new) for the delta column
  aria: string;
  change: string; // delta in words for the hidden table
}

interface Tail {
  name: string; // 'N more' or 'Other'
  rest: number;
}

type Mode = 'wide' | 'narrow' | 'present';

/** Below this width rows go two-line: label and count, then a full-width rail with share and change. */
const NARROW_PX = 460;

/**
 * Ranked horizontal bars; each row is a button that emits its label. Renders nothing for no rows.
 * Rows share one column grid (CSS subgrid), so counts, shares and changes line up down the list.
 * Buttons carry a short name (label + count); the full breakdown lives in a visually hidden table.
 */
@Component({
  selector: 'tk-bar-list',
  standalone: true,
  imports: [CountUpDirective, DeltaChipComponent, NgIcon],
  providers: [provideIcons({ lucideListFilter })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown().length) {
      <div [class]="'list ' + mode()" [class.numbered]="numbered()" [class.focusing]="highlight() !== null">
        @if (showSplit()) {
          <ul class="legend" aria-hidden="true">
            <li><span class="key" [style.background]="issueColor"></span>Issues</li>
            <li><span class="key" [style.background]="enquiryColor"></span>Enquiries</li>
          </ul>
        }
        <ol [attr.aria-label]="label()" [style.grid-template-columns]="columns()">
          @for (s of shown(); track s.row.label; let i = $index) {
            <li [style.--i]="i" [class.lit]="s.row.label === highlight()">
              <button type="button" class="row" [attr.aria-label]="s.aria" (click)="pick.emit(s.row.label)"
                (pointerenter)="hoverLabel.emit(s.row.label)" (pointerleave)="hoverLabel.emit(null)"
                (focus)="hoverLabel.emit(s.row.label)" (blur)="hoverLabel.emit(null)">
                @if (numbered()) {<span class="rank">{{ s.rank }}</span>}
                <span class="label" [title]="s.row.label">
                  <span class="text">{{ s.row.label }}</span>
                  @if (s.row.new && !showDelta()) {<span class="new">New</span>}
                </span>
                <span class="bar">
                  <span class="track" [class.some]="s.row.count > 0" [style.width.%]="s.widthPct">
                    @if (s.split) {
                      @if (s.row.issues > 0) {<span class="part" [style.flex-grow]="s.row.issues" [style.background]="issueColor"></span>}
                      @if (s.row.enquiries > 0) {<span class="part" [style.flex-grow]="s.row.enquiries" [style.background]="enquiryColor"></span>}
                    } @else {
                      <span class="part" [style.flex-grow]="1"></span>
                    }
                  </span>
                </span>
                <span class="count" [appCountUp]="s.row.count"></span>
                <span class="meta">
                  @if (showShare()) {<span class="share">{{ pct(s.row.share) }}</span>}
                  @if (showDelta()) {
                    @if (s.compared) {
                      <tk-delta [pct]="s.row.delta_pct" [abs]="s.row.delta" [isNew]="s.row.new" [goodWhen]="goodWhen()" [size]="size() === 'present' ? 'lg' : 'sm'"
                        [compact]="mode() === 'narrow'" />
                    } @else {
                      <span class="no-delta"></span>
                    }
                  }
                </span>
                @if (action() && mode() === 'wide') {
                  <span class="action" aria-hidden="true"><ng-icon name="lucideListFilter" size="13" />{{ action() }}</span>
                }
              </button>
            </li>
          }
        </ol>
        @if (tail(); as t) {<p class="tail">{{ t.name }}: {{ count(t.rest) }}</p>}
        <div class="sr-only">
          <table>
            <caption>{{ label() }}</caption>
            <thead><tr><th scope="col">Rank</th><th scope="col">Label</th><th scope="col">Tickets</th>
              @if (showSplit()) {<th scope="col">Issues</th><th scope="col">Enquiries</th>}
              @if (showShare()) {<th scope="col">Share</th>}
              @if (showDelta()) {<th scope="col">Change</th>}</tr></thead>
            <tbody>
              @for (s of shown(); track s.row.label) {
                <tr><td>{{ s.rank }}</td><th scope="row">{{ s.row.label }}@if (s.row.new) { (new)}</th><td>{{ fmt(s.row.count) }}</td>
                  @if (showSplit()) {<td>{{ fmt(s.row.issues) }}</td><td>{{ fmt(s.row.enquiries) }}</td>}
                  @if (showShare()) {<td>{{ pct(s.row.share) }}</td>}
                  @if (showDelta()) {<td>{{ s.change }}</td>}</tr>
              }
            </tbody>
            @if (tail(); as t) {<tfoot><tr><td></td><th scope="row">{{ t.name }}</th><td>{{ fmt(t.rest) }}</td></tr></tfoot>}
          </table>
        </div>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: block; min-width: 0; }
    .sr-only {
      position: absolute; top: 0; left: 0; width: 1px; height: 1px; padding: 0; margin: -1px;
      overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; border: 0;
    }
    .legend { display: flex; gap: var(--s3); margin: 0 0 var(--s1); padding: 0; list-style: none; color: var(--ink-3); font-size: 12px; }
    .legend li { display: inline-flex; align-items: center; gap: 6px; }
    .key { width: 10px; height: 10px; border-radius: 2px; }
    /* one grid for the whole list; rows are subgrids so every numeric column lines up.
       The list bleeds 10px so row text aligns with the card title while hover fills reach the padding. */
    ol { display: grid; column-gap: var(--s3); margin: 0 -10px; padding: 0; list-style: none; }
    li { display: grid; grid-column: 1 / -1; grid-template-columns: subgrid; transition: opacity var(--dur-1) var(--ease-out); }
    .row {
      position: relative; display: grid; grid-column: 1 / -1; grid-template-columns: subgrid;
      align-items: center; row-gap: 6px; width: 100%; padding: 8px 10px;
      border: 0; border-radius: var(--r1); background: transparent; color: var(--ink); text-align: left; cursor: pointer;
      font: inherit; font-size: var(--t-small, 13px); line-height: 1.35;
      transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .row:focus-visible { outline: 2px solid var(--duty); outline-offset: -2px; }
    .row:active { background: var(--raise); transform: scale(0.99); }
    .rank { grid-row: 1; grid-column: rank; color: var(--ink-3); font-family: var(--font-mono); font-variant-numeric: tabular-nums; text-align: right; }
    .label { grid-row: 1; grid-column: label; display: flex; align-items: baseline; gap: 8px; min-width: 0; }
    .text { min-width: 0; overflow: hidden; white-space: nowrap; }
    .text.clipped { -webkit-mask-image: linear-gradient(90deg, #000 calc(100% - 28px), transparent); mask-image: linear-gradient(90deg, #000 calc(100% - 28px), transparent); }
    .new {
      flex: none; padding: 1px 7px; border-radius: 999px; align-self: center;
      background: var(--duty-tint); color: var(--duty-hover); font-size: 12px; font-weight: 600; letter-spacing: 0.02em;
    }
    .bar { grid-row: 2; grid-column: label; display: flex; height: 6px; border-radius: 3px; background: var(--line-soft); box-shadow: var(--neu-inset); }
    .track {
      display: flex; gap: 2px; height: 100%; border-radius: 3px; overflow: hidden;
      transition: width var(--dur-3) var(--ease-out), filter var(--dur-1) var(--ease-out);
    }
    .track.some { min-width: 3px; }
    .part { min-width: 1px; height: 100%; background: var(--c-single); transition: flex-grow var(--dur-3) var(--ease-out); }
    .count, .share { font-family: var(--font-mono); font-variant-numeric: tabular-nums; text-align: right; white-space: nowrap; }
    .count { grid-row: 1; grid-column: count; font-weight: 600; }
    .meta { display: contents; }
    .share { grid-row: 1; grid-column: share; color: var(--ink-3); }
    tk-delta, .no-delta { grid-row: 1; grid-column: delta; justify-content: flex-end; white-space: nowrap; }
    .action {
      grid-row: 2; grid-column: count / -1; justify-self: end; display: inline-flex; align-items: center; gap: 4px;
      color: var(--ink-3); font-size: 12px; line-height: 1; opacity: 0; transform: translateX(-4px);
      transition: opacity var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .row:focus-visible .action { opacity: 1; transform: none; }
    .tail { margin: var(--s1) 0 0; color: var(--ink-3); font-size: var(--t-small, 13px); }
    /* another chart points at a row: it lifts, the rest recede */
    .focusing li:not(.lit) { opacity: 0.45; }
    li.lit .row { background: var(--raise); }
    li.lit .track { filter: brightness(1.15); }
    /* narrow (phones): label and count, then the rail with share and change under it */
    .narrow .text { white-space: normal; overflow-wrap: anywhere; }
    .narrow .label { align-items: flex-start; flex-wrap: wrap; row-gap: 2px; }
    .narrow .row { padding: 10px; row-gap: 8px; }
    .narrow .meta { grid-row: 2; grid-column: count; display: flex; align-items: center; justify-content: flex-end; gap: var(--s2); }
    .narrow .share { display: none; }
    .narrow tk-delta { grid-row: auto; grid-column: auto; }
    .narrow .no-delta { display: none; }
    .narrow .bar { height: 8px; border-radius: 4px; }
    .narrow .track { border-radius: 4px; }
    /* present (deck): one line per row, label and bar side by side at projector scale */
    .present .row { min-height: 56px; font-size: 20px; padding: 6px 8px; }
    .present .text { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow-wrap: anywhere; }
    .present .bar { grid-row: 1; grid-column: bar; height: 18px; background: none; border-radius: 0; box-shadow: none; }
    .present .track { border-radius: 0 4px 4px 0; }
    .present .share { color: var(--ink-2); }
    .present .legend, .present .tail { font-size: 16px; }
    @media (hover: hover) {
      .row:hover { background: var(--raise); }
      .row:hover .track { filter: brightness(1.15); }
      .row:hover .action { opacity: 1; transform: none; }
    }
    @media (pointer: coarse) { .row { min-height: 44px; } }
    @media (prefers-reduced-motion: no-preference) {
      .track {
        transform-origin: left center;
        animation: grow var(--dur-3) var(--ease-out) backwards; animation-delay: calc(min(var(--i, 0), 10) * 30ms);
      }
    }
    @media (prefers-reduced-motion: reduce) { .track, .part { transition: none; } }
    @keyframes grow { from { transform: scaleX(0); } }
  `,
})
export class BarListComponent {
  readonly rows = input.required<RankRow[]>();
  readonly limit = input(10);
  readonly total = input<number | null>(null);
  readonly showSplit = input(true);
  readonly showDelta = input(true);
  readonly showShare = input(true);
  readonly numbered = input(false);
  readonly size = input<ChartSize>('compact');
  readonly label = input.required<string>();
  /** How the change column is coloured; 'neutral' for loads that are neither good nor bad (teams). */
  readonly goodWhen = input<GoodWhen>('down');
  /** Label of a row another chart points at: it lifts and the other rows recede. */
  readonly highlight = input<string | null>(null);
  /** Word shown at the end of a hovered row (e.g. 'Filter') to say what a click does. */
  readonly action = input('');
  readonly pick = output<string>();
  /** The row under the pointer or focus, for cross-highlighting (null when it leaves). */
  readonly hoverLabel = output<string | null>();

  protected readonly issueColor = SERIES_COLOR.issue;
  protected readonly enquiryColor = SERIES_COLOR.enquiry;
  protected readonly fmt = fmtInt;

  private readonly width = hostWidth(640);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly mode = computed<Mode>(() =>
    this.size() === 'present' ? (this.width() < NARROW_PX ? 'narrow' : 'present') : this.width() < NARROW_PX ? 'narrow' : 'wide',
  );

  /** Named column tracks for the list grid; only the columns this list shows (empty tracks would still add gaps). */
  protected readonly columns = computed(() => {
    const rank = this.numbered() ? '[rank] 2ch ' : '';
    switch (this.mode()) {
      case 'narrow':
        return `${rank}[label] minmax(0, 1fr) [count] auto`;
      case 'present':
        return `${rank}[label] minmax(0, 1.1fr) [bar] minmax(48px, 1fr) [count] auto${this.tracks()}`;
      default:
        return `${rank}[label] minmax(0, 1fr) [count] auto${this.tracks()}`;
    }
  });

  protected readonly shown = computed<ShownRow[]>(() => {
    const rows = this.rows().slice(0, Math.max(0, this.limit()));
    const max = Math.max(0, ...rows.map((r) => r.count));
    return rows.map((row, i) => ({
      row,
      rank: i + 1,
      widthPct: max > 0 ? (Math.max(0, row.count) / max) * 100 : 0,
      split: this.showSplit() && row.issues + row.enquiries > 0,
      compared: row.delta_pct !== null || (row.delta ?? 0) > 0,
      aria: this.describe(row),
      change: this.change(row),
    }));
  });

  /** "N more: M tickets" when the period total exceeds what the shown rows add up to. */
  protected readonly tail = computed<Tail | null>(() => {
    const total = this.total();
    const shown = this.shown();
    if (total === null || !shown.length) return null;
    const rest = total - shown.reduce((s, r) => s + r.row.count, 0);
    if (rest <= 0) return null;
    const more = this.rows().length - shown.length;
    return { name: more > 0 ? `${fmtInt(more)} more` : 'Other', rest };
  });

  constructor() {
    // fade (rather than cut with an ellipsis) only the labels that do not fit
    effect(() => {
      this.shown();
      this.width();
      this.mode();
      untracked(() => afterNextRender(() => this.markClipped(), { injector: this.injector }));
    });
  }

  protected count(n: number): string {
    return `${fmtInt(n)} ${n === 1 ? 'ticket' : 'tickets'}`;
  }

  /** Shares always carry one decimal so the column's decimal points line up. */
  protected pct(share: number): string {
    return formatCount(share, 'pct1');
  }

  private tracks(): string {
    return `${this.showShare() ? ' [share] auto' : ''}${this.showDelta() ? ' [delta] auto' : ''}`;
  }

  private markClipped(): void {
    this.host.nativeElement.querySelectorAll<HTMLElement>('.text').forEach((t) => {
      t.classList.toggle('clipped', t.scrollWidth > t.clientWidth + 1);
    });
  }

  /** Short accessible name for the row button; the hidden table carries split, share and change. */
  private describe(row: RankRow): string {
    const name = `${row.label}: ${this.count(row.count)}`;
    return row.new ? `${name}, new this period` : name;
  }

  private change(row: RankRow): string {
    const pct = row.delta_pct;
    if (pct === null) return (row.delta ?? 0) > 0 ? `new (${signed(row.delta ?? 0)})` : 'no comparison';
    if (pct === 0) return 'no change';
    const words = `${pct > 0 ? 'up' : 'down'} ${fmt1(Math.abs(pct))}%`;
    return row.delta === null ? words : `${words} (${signed(row.delta)})`;
  }
}
