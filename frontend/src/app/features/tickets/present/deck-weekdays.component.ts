import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Heatmap } from '../models';
import { fmtInt } from '../ui/chart-math';
import { weekdayTotals } from './deck-model';

/** Tickets per weekday under the heatmap: the busiest day in orange, the rest quiet, so the headline is visible. */
@Component({
  selector: 'app-deck-weekdays',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ol aria-label="Tickets by weekday">
      @for (d of days(); track d.day; let k = $index) {
        <li [style.--k]="k" [class.busiest]="d.busiest" [attr.aria-label]="d.name + ': ' + fmt(d.total) + ' tickets, ' + d.share + ' percent'">
          <span class="day" aria-hidden="true">{{ d.day }}</span>
          <span class="val" aria-hidden="true">{{ fmt(d.total) }}<span class="share">{{ d.share }}%</span></span>
          <span class="track" aria-hidden="true"><span class="fill" [style.width.%]="d.width"></span></span>
        </li>
      }
    </ol>
  `,
  styles: `
    :host { display: block; }
    ol { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: clamp(12px, 1.6vw, 28px); margin: 0; padding: 0; list-style: none; }
    li { display: grid; gap: 6px; min-width: 0; }
    .day { color: var(--ink-2); font-size: clamp(15px, 1.1vw, 19px); font-weight: 600; }
    .val { font-family: var(--font-figure); font-weight: var(--w-figure); font-size: clamp(22px, 1.8vw, 32px); color: var(--ink); }
    .share { margin-left: 10px; color: var(--ink-3); font-size: 0.6em; font-weight: 500; }
    .track { height: 6px; border-radius: 0 3px 3px 0; background: var(--line-soft); }
    .fill { display: block; height: 100%; min-width: 2px; border-radius: 0 3px 3px 0; background: var(--line-strong); }
    .busiest .fill { background: var(--duty); }
    .busiest .day { color: var(--ink); }
    @media (prefers-reduced-motion: no-preference) {
      .fill { animation: wd-grow 500ms var(--ease-out, ease-out) both; animation-delay: calc(150ms + var(--k, 0) * 40ms); transform-origin: left; }
    }
    @keyframes wd-grow { from { transform: scaleX(0); } }
    /* phone: seven rows of day, bar, value and share, so nothing has to share a 50px column */
    @media (max-width: 640px) {
      ol { grid-template-columns: minmax(0, 1fr); gap: 10px; }
      li { grid-template-columns: 2.6em minmax(0, 1fr) auto; align-items: center; gap: 12px; }
      .day, .track, .val { grid-row: 1; }
      .day { grid-column: 1; font-size: 15px; }
      .track { grid-column: 2; height: 8px; }
      .val { grid-column: 3; font-size: 17px; text-align: right; }
      .share { display: inline-block; min-width: 3.5ch; margin-left: 8px; font-size: 14px; text-align: right; }
    }
  `,
})
export class DeckWeekdaysComponent {
  readonly heatmap = input.required<Heatmap>();
  protected readonly fmt = fmtInt;

  protected readonly days = computed(() => {
    const days = weekdayTotals(this.heatmap());
    const max = Math.max(0, ...days.map((d) => d.total));
    return days.map((d) => ({ ...d, width: max > 0 ? (d.total / max) * 100 : 0 }));
  });
}
