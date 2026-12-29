import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { Resolution } from '../models';
import { fmt1, fmtInt } from '../ui/chart-math';
import { DeckFigureComponent } from './deck-figure.component';
import { duration, durationText } from './deck-model';

interface Bar {
  label: string;
  value: string;
  width: number; // % of the track
  aria: string;
}

const WITHIN: readonly { key: keyof Resolution['within']; label: string }[] = [
  { key: '1d', label: '1 day' },
  { key: '3d', label: '3 days' },
  { key: '5d', label: '5 days' },
];
const MAX_PRIORITIES = 5;

/** Resolution slide body: median and p90 figures, share resolved within 1/3/5 days, median by priority. */
@Component({
  selector: 'app-deck-resolution',
  standalone: true,
  imports: [DeckFigureComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="layout">
      <div class="stats">
        <dl>
          <div><dt>Median time to resolve</dt><dd><app-deck-figure [value]="median().value" /><span class="unit">{{ median().unit }}</span></dd></div>
          <div><dt>9 in 10 resolved within</dt><dd><app-deck-figure [value]="p90().value" /><span class="unit">{{ p90().unit }}</span></dd></div>
        </dl>
        <p class="basis">Based on {{ basis() }}</p>
      </div>
      <div class="bars">
        <section aria-labelledby="deck-res-within">
          <h3 id="deck-res-within">Resolved within</h3>
          <ul>
            @for (b of within(); track b.label; let k = $index) {
              <li [attr.aria-label]="b.aria" [style.--k]="k">
                <span class="lbl">{{ b.label }}</span>
                <span class="track"><span class="fill" [style.width.%]="b.width"></span></span>
                <span class="val">{{ b.value }}</span>
              </li>
            }
          </ul>
        </section>
        @if (priorities().length) {
          <section aria-labelledby="deck-res-priority">
            <h3 id="deck-res-priority">Median by priority</h3>
            <ul>
              @for (b of priorities(); track b.label; let k = $index) {
                <li [attr.aria-label]="b.aria" [style.--k]="k + 3">
                  <span class="lbl" [title]="b.label">{{ b.label }}</span>
                  <span class="track"><span class="fill" [style.width.%]="b.width"></span></span>
                  <span class="val">{{ b.value }}</span>
                </li>
              }
            </ul>
          </section>
        }
      </div>
    </div>
  `,
  styles: `
    :host { display: block; }
    .layout { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.2fr); gap: clamp(32px, 5vw, 96px); align-items: start; }
    .stats, dl { display: grid; gap: clamp(20px, 4vh, 44px); margin: 0; }
    dt { color: var(--ink-2); font-size: clamp(16px, 1.25vw, 22px); }
    dd { margin: 4px 0 0; font-family: var(--font-figure); font-weight: var(--w-figure); font-size: clamp(56px, 9vh, 112px); line-height: 1; color: var(--ink); letter-spacing: -0.02em; }
    .unit { margin-left: 0.18em; font-family: var(--font-ui); font-weight: 550; font-size: 0.42em; color: var(--ink-2); letter-spacing: 0; }
    .basis { margin: 0; color: var(--ink-3); font-size: clamp(14px, 1vw, 17px); }
    .bars { display: grid; gap: clamp(24px, 4.5vh, 48px); }
    h3 { margin: 0 0 var(--s2); color: var(--ink-2); font-size: clamp(16px, 1.25vw, 22px); font-weight: 600; }
    ul { display: grid; gap: clamp(8px, 1.4vh, 14px); margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: minmax(6em, 9em) 1fr 6ch; align-items: center; gap: var(--s3); font-size: clamp(16px, 1.3vw, 22px); }
    .lbl { padding-right: 20px; color: var(--ink); white-space: nowrap; overflow: hidden; mask-image: linear-gradient(90deg, #000 calc(100% - 20px), transparent); }
    .track { height: clamp(14px, 2vh, 20px); border-radius: 0 4px 4px 0; background: var(--line-soft); overflow: hidden; }
    .fill { display: block; height: 100%; min-width: 2px; border-radius: 0 4px 4px 0; background: var(--duty); }
    .val { font-family: var(--font-mono); font-weight: 600; text-align: right; color: var(--ink); }
    @media (prefers-reduced-motion: no-preference) {
      .fill { animation: res-grow 500ms var(--ease-out, ease-out) both; animation-delay: calc(200ms + var(--k, 0) * 60ms); transform-origin: left center; }
    }
    @keyframes res-grow { from { transform: scaleX(0); } }
    @media (max-width: 640px) {
      .layout { grid-template-columns: minmax(0, 1fr); gap: 32px; }
      .stats dl { grid-template-columns: 1fr 1fr; gap: 16px; }
      dt { font-size: 15px; }
      dd { font-size: clamp(40px, 12vw, 64px); }
      h3 { font-size: 16px; }
      li { grid-template-columns: minmax(5em, 7em) 1fr 6ch; font-size: 16px; gap: 12px; }
    }
    @media (max-height: 500px) and (min-width: 641px) {
      dd { font-size: clamp(44px, 16vh, 72px); }
      .stats, dl, .bars { gap: 16px; }
    }
  `,
})
export class DeckResolutionComponent {
  readonly resolution = input.required<Resolution>();

  protected readonly median = computed(() => duration(this.resolution().median_hours));
  protected readonly p90 = computed(() => duration(this.resolution().p90_hours));
  protected readonly basis = computed(() => {
    const n = this.resolution().count;
    return `${fmtInt(n)} resolved ${n === 1 ? 'ticket' : 'tickets'}`;
  });

  protected readonly within = computed<Bar[]>(() =>
    WITHIN.map(({ key, label }) => {
      const share = this.resolution().within[key];
      return { label, value: `${fmt1(share)}%`, width: share, aria: `${label}: ${fmt1(share)} percent` };
    }),
  );

  protected readonly priorities = computed<Bar[]>(() => {
    const rows = this.resolution().by_priority.slice(0, MAX_PRIORITIES);
    const max = Math.max(0, ...rows.map((r) => r.median_hours));
    return rows.map((r) => ({
      label: r.label,
      value: durationText(r.median_hours),
      width: max > 0 ? (r.median_hours / max) * 100 : 0,
      aria: `${r.label}: median ${durationText(r.median_hours)}, ${fmtInt(r.count)} tickets`,
    }));
  });
}
