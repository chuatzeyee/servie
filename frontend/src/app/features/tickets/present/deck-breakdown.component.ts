import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { RankRow } from '../models';
import { fmtInt } from '../ui/chart-math';

interface Row {
  label: string;
  count: string;
  width: number; // % of the drill total
  aria: string;
}

/**
 * A drill-down breakdown: rows scaled to the drilled slice's total (not to the top row), so a 1-ticket application
 * draws a sliver next to a 215-ticket topic. A lone row reads better as a sentence.
 */
@Component({
  selector: 'app-deck-breakdown',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (only(); as o) {
      <p class="only">
        <button type="button" class="link" [attr.aria-label]="o.label + ': drill in'" (click)="pick.emit(o.label)">{{ o.label }}</button>
        is the only {{ noun() }} named, on <span class="num">{{ o.count }}</span> of <span class="num">{{ totalText() }}</span>
        {{ total() === 1 ? 'ticket' : 'tickets' }}.
      </p>
    } @else {
      <ol [attr.aria-label]="label()">
        @for (r of shown(); track r.label; let k = $index) {
          <li [style.--k]="k">
            <button type="button" class="row" [attr.aria-label]="r.aria" (click)="pick.emit(r.label)">
              <span class="name" [title]="r.label">{{ r.label }}</span>
              <span class="count">{{ r.count }}</span>
              <span class="track" aria-hidden="true"><span class="fill" [style.width.%]="r.width"></span></span>
            </button>
          </li>
        }
      </ol>
    }
  `,
  styles: `
    :host { display: block; }
    /* rows keep their hover padding but their text lines up with the panel heading */
    ol { display: grid; gap: 2px; margin: 0 -10px; padding: 0; list-style: none; }
    .row {
      display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: baseline; gap: 6px 16px; width: 100%;
      padding: 8px 10px; border: 0; border-radius: var(--r1); background: transparent; color: var(--ink);
      font: inherit; font-size: clamp(15px, 1.05vw, 18px); line-height: 1.3; text-align: left; cursor: pointer;
      transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .row:active { background: var(--raise); transform: scale(0.99); transition-duration: 60ms; }
    .row:focus-visible { outline: 2px solid var(--duty); outline-offset: -2px; }
    .name { min-width: 0; overflow-wrap: anywhere; } /* wraps in full: no line clamp (it would draw an ellipsis) */
    .count, .num { font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 600; }
    .track { grid-column: 1 / -1; height: 6px; border-radius: 3px; background: var(--line-soft); overflow: hidden; }
    .fill { display: block; height: 100%; min-width: 3px; border-radius: 3px; background: var(--duty); transform-origin: left center; }
    .only { margin: 0; padding: 4px 0; color: var(--ink-2); font-size: clamp(16px, 1.15vw, 20px); line-height: 1.45; }
    .link {
      padding: 0; border: 0; background: none; color: var(--ink); font: inherit; font-weight: 600; cursor: pointer;
      text-decoration: underline; text-decoration-color: var(--line-strong); text-underline-offset: 4px;
    }
    .link:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; border-radius: 2px; }
    @media (hover: hover) {
      .row:hover { background: var(--raise); }
      .link:hover { text-decoration-color: var(--duty); }
    }
    @media (pointer: coarse) { .row { min-height: 44px; } }
    @media (prefers-reduced-motion: no-preference) {
      .fill { animation: bd-grow 500ms var(--ease-out) both; animation-delay: calc(120ms + var(--k, 0) * 50ms); }
    }
    @keyframes bd-grow { from { transform: scaleX(0); } }
  `,
})
export class DeckBreakdownComponent {
  readonly rows = input.required<RankRow[]>();
  /** Tickets in the drilled slice: every bar is a share of this. */
  readonly total = input.required<number>();
  readonly limit = input(5);
  /** Singular name of what the rows are: 'application', 'team', 'topic', 'topic family'. */
  readonly noun = input.required<string>();
  readonly label = input.required<string>();
  readonly pick = output<string>();

  protected readonly totalText = computed(() => fmtInt(this.total()));

  protected readonly only = computed(() => {
    const rows = this.rows();
    return rows.length === 1 ? { label: rows[0].label, count: fmtInt(rows[0].count) } : null;
  });

  protected readonly shown = computed<Row[]>(() => {
    const total = Math.max(this.total(), ...this.rows().map((r) => r.count), 1);
    return this.rows()
      .slice(0, this.limit())
      .map((r) => ({
        label: r.label,
        count: fmtInt(r.count),
        width: (r.count / total) * 100,
        aria: `${r.label}: ${fmtInt(r.count)} ${r.count === 1 ? 'ticket' : 'tickets'}`,
      }));
  });
}
