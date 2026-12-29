import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideActivity,
  lucideCalendarDays,
  lucideChevronRight,
  lucideSparkles,
  lucideTag,
  lucideTarget,
  lucideTrendingDown,
  lucideTrendingUp,
  lucideTriangleAlert,
} from '@ng-icons/lucide';
import { Finding, FindingKind } from '../models';
import { DrillTarget, RankDim } from './deck-drill-model';
import { FINDINGS_LIMIT } from './deck-model';

const ICON: Record<FindingKind, string> = {
  stale: 'lucideTriangleAlert',
  normal: 'lucideActivity',
  volume: 'lucideActivity',
  riser: 'lucideTrendingUp',
  faller: 'lucideTrendingDown',
  new: 'lucideSparkles',
  busiest_day: 'lucideCalendarDays',
  concentration: 'lucideTarget',
  quality: 'lucideTag',
};

const DRILL_DIMS: readonly RankDim[] = ['topic', 'family', 'application', 'team'];

interface Row {
  finding: Finding;
  icon: string;
  target: DrillTarget | null;
}

/** A finding drills when its filter names exactly one rank dimension (e.g. a topic). */
function drillTarget(f: Finding): DrillTarget | null {
  const entries = Object.entries(f.filter ?? {}).filter(([, v]) => typeof v === 'string' && v !== '');
  if (entries.length !== 1) return null;
  const [key, label] = entries[0] as [string, string];
  const dim = DRILL_DIMS.find((d) => d === key);
  return dim ? { dim, label } : null;
}

/** Findings in large type: icon by kind, tinted by severity; drillable ones are buttons. */
@Component({
  selector: 'app-deck-findings',
  standalone: true,
  imports: [NgIcon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [
    provideIcons({
      lucideActivity, lucideCalendarDays, lucideChevronRight, lucideSparkles, lucideTag, lucideTarget,
      lucideTrendingDown, lucideTrendingUp, lucideTriangleAlert,
    }),
  ],
  template: `
    <ul [class.large]="large()">
      @for (r of rows(); track r.finding.id; let k = $index) {
        <li [class]="r.finding.severity" [style.--k]="k">
          @if (r.target; as t) {
            <button type="button" class="item" [attr.aria-label]="r.finding.text + '. Drill in'" (click)="drill.emit(t)">
              <span class="badge" aria-hidden="true"><ng-icon [name]="r.icon" [size]="iconSize()" /></span>
              <span class="text">{{ r.finding.text }}</span>
              <ng-icon class="go" name="lucideChevronRight" size="24" aria-hidden="true" />
            </button>
          } @else {
            <div class="item">
              <span class="badge" aria-hidden="true"><ng-icon [name]="r.icon" [size]="iconSize()" /></span>
              <span class="text">{{ r.finding.text }}</span>
            </div>
          }
        </li>
      }
    </ul>
  `,
  styles: `
    :host { display: block; }
    ul { display: grid; gap: clamp(6px, 1.2vh, 14px); margin: 0; padding: 0; list-style: none; }
    .item {
      display: flex; align-items: center; gap: clamp(14px, 1.4vw, 24px); width: 100%;
      padding: clamp(10px, 1.6vh, 18px) clamp(12px, 1.2vw, 20px); border: 0; border-radius: var(--r3);
      background: transparent; color: var(--ink); font: inherit; text-align: left;
    }
    button.item { cursor: pointer; transition: background var(--dur-1) var(--ease-out), transform var(--dur-1) var(--ease-out); }
    button.item:active { background: var(--raise); transform: scale(0.99); transition-duration: 60ms; }
    button.item:focus-visible { outline: 2px solid var(--duty); outline-offset: 2px; }
    .badge {
      flex: none; display: grid; place-items: center;
      width: clamp(44px, 3.4vw, 60px); height: clamp(44px, 3.4vw, 60px); border-radius: 50%;
      background: var(--raise); color: var(--ink-3);
    }
    .notable .badge { background: var(--duty-tint); color: var(--duty); }
    .warn .badge { background: color-mix(in oklab, var(--warn) 16%, transparent); color: var(--warn); }
    .text { flex: 1; min-width: 0; font-size: clamp(22px, 2vw, 36px); line-height: 1.25; text-wrap: pretty; }
    .large .text { font-size: clamp(26px, 2.5vw, 44px); font-weight: 550; }
    .go { flex: none; color: var(--ink-3); opacity: 0; transition: opacity var(--dur-2) var(--ease-out), transform var(--dur-2) var(--ease-out); }
    button.item:focus-visible .go { opacity: 1; }
    @media (hover: hover) {
      button.item:hover { background: var(--raise); }
      button.item:hover .go { opacity: 1; transform: translateX(3px); }
    }
    /* touch has no hover to reveal the drill cue, so it always shows */
    @media (hover: none) { .go { opacity: 0.8; } }
    @media (prefers-reduced-motion: no-preference) {
      li { animation: fd-in 360ms var(--ease-out, ease-out) both; animation-delay: calc(160ms + var(--k, 0) * 70ms); }
    }
    @keyframes fd-in { from { opacity: 0; transform: translateY(8px); } }
    @media (max-width: 640px) {
      .item { gap: 14px; padding: 12px 4px; }
      .badge { width: 40px; height: 40px; }
      .text, .large .text { font-size: 18px; line-height: 1.35; }
      .go { width: 20px; }
    }
    @media (max-height: 500px) and (min-width: 641px) {
      .text { font-size: 20px; }
      .item { padding-block: 8px; }
    }
  `,
})
export class DeckFindingsComponent {
  readonly findings = input.required<Finding[]>();
  readonly limit = input(FINDINGS_LIMIT);
  readonly large = input(false);
  readonly drill = output<DrillTarget>();

  protected readonly iconSize = computed(() => (this.large() ? '30' : '26'));
  protected readonly rows = computed<Row[]>(() =>
    this.findings()
      .slice(0, this.limit())
      .map((finding) => ({ finding, icon: ICON[finding.kind], target: drillTarget(finding) })),
  );
}
