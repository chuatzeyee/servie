import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CountUpDirective } from '../../../core/count-up.directive';
import { SERIES_COLOR } from '../ui/chart-math';
import { DeltaChipComponent } from '../ui/delta-chip.component';
import { DigestTile } from './report-model';

/** The report's headline numbers in one compact strip: what the PNG and the email will say. */
@Component({
  selector: 'app-report-digest',
  standalone: true,
  imports: [CountUpDirective, DeltaChipComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="digest" aria-label="Report numbers">
      @for (t of tiles(); track t.key) {
        <div class="cell">
          <span class="label">
            @if (t.accent) {<span class="swatch" [style.background]="colors[t.accent]"></span>}
            {{ t.label }}
          </span>
          <span class="line">
            @if (t.noData) {<span class="value none">No data</span>}
            @else {<span class="value" [appCountUp]="t.value"></span>}
            <tk-delta [pct]="t.deltaPct" [abs]="t.deltaAbs" />
          </span>
          <span class="hint" [title]="t.hint">{{ t.hint }}</span>
        </div>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .digest {
      display: grid; grid-template-columns: repeat(3, minmax(0, 1fr));
      background: var(--card); border: 1px solid var(--line); border-radius: var(--r3); box-shadow: var(--neu-raised);
    }
    .cell { display: grid; gap: 4px; align-content: start; min-width: 0; padding: var(--s4) var(--ta-pad); }
    .cell + .cell { border-left: 1px solid var(--line); }
    .label {
      display: flex; align-items: center; gap: 8px; color: var(--ink-3);
      font-size: var(--t-label); font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase;
    }
    .swatch { width: 10px; height: 10px; border-radius: 2px; flex: none; }
    .line { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px var(--s3); }
    .value {
      color: var(--ink); font-family: var(--font-figure); font-size: 34px; font-weight: var(--w-figure); line-height: 1.15;
      font-variant-numeric: tabular-nums;
    }
    .value.none { color: var(--ink-3); font-family: var(--font-ui); font-size: 22px; line-height: 1.8; }
    /* two lines at most: long topic names wrap instead of being cut */
    .hint {
      display: -webkit-box; overflow: hidden; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
      color: var(--ink-3); font-size: var(--t-small); line-height: 1.45;
    }
    @media (max-width: 640px) {
      .digest { grid-template-columns: minmax(0, 1fr); }
      .cell { padding: var(--s3) var(--s4); }
      .cell + .cell { border-left: 0; border-top: 1px solid var(--line); }
      .value { font-size: 28px; }
    }
  `,
})
export class ReportDigestComponent {
  readonly tiles = input.required<DigestTile[]>();

  protected readonly colors = SERIES_COLOR;
}
