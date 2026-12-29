import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowDown, lucideArrowUp } from '@ng-icons/lucide';
import { CountUpDirective, formatCount } from '../../../core/count-up.directive';
import { fmt1, fmtInt } from './chart-math';

export type GoodWhen = 'up' | 'down' | 'neutral';
type Direction = 'up' | 'down' | 'flat';
type Tone = 'good' | 'bad' | 'neutral';

const ICON: Record<Direction, string> = { up: 'lucideArrowUp', down: 'lucideArrowDown', flat: '' };
const MINUS = '-';

/**
 * Change versus the comparison period: arrow icon + signed text, coloured by whether the move is good.
 * Figures count to their new values; nothing to compare shows a quiet 'No comparison', a zero base
 * shows 'New' and an unchanged value 'No change'.
 */
@Component({
  selector: 'tk-delta',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgIcon, CountUpDirective],
  providers: [provideIcons({ lucideArrowDown, lucideArrowUp })],
  template: `
    @switch (kind()) {
      @case ('move') {
        <span [class]="'delta ' + size() + ' ' + tone()" role="img" [attr.aria-label]="aria()" [attr.data-text]="text()"
          >@if (glyph()) {<ng-icon class="glyph" [name]="glyph()" size="1em" aria-hidden="true" />}<span
            [appCountUp]="absPct()" countUpFormat="pct1"></span>@if (abs() !== null && !compact()) {<span class="abs"> ({{ sign() }}<span
            [appCountUp]="absAbs()"></span>)</span>}</span
        >
      }
      @case ('count') {
        <span [class]="'delta count ' + size() + ' ' + countTone()" role="img" [attr.aria-label]="countAria()" [attr.data-text]="signedAbs()">{{ signedAbs() }}</span>
      }
      @case ('new') {
        <span [class]="'delta new ' + size()" role="img" [attr.aria-label]="aria()" data-text="New">New</span>
      }
      @case ('same') {
        <span [class]="'delta same ' + size()" role="img" aria-label="no change" data-text="No change">No change</span>
      }
      @default {
        <span [class]="'delta none ' + size()" role="img" aria-label="no comparison" data-text="No comparison">No comparison</span>
      }
    }
  `,
  styles: `
    :host { display: inline-flex; }
    .delta {
      white-space: nowrap; transition: color var(--dur-2) var(--ease-out);
      font-family: var(--font-mono); font-variant-numeric: tabular-nums; font-weight: 500;
    }
    .sm { font-size: var(--t-small, 13px); }
    .lg { font-size: var(--t-h2, 17px); }
    .glyph { margin-right: 0.2em; vertical-align: -0.125em; }
    .bad { color: var(--warn); }
    .good { color: var(--ok); }
    .neutral { color: var(--ink-2); }
    .none, .same { color: var(--ink-3); font-family: var(--font-ui); font-weight: 400; }
    .new {
      padding: 1px 7px; border-radius: 999px; background: var(--duty-tint); color: var(--duty-hover);
      font-family: var(--font-ui); font-size: 12px; font-weight: 600; letter-spacing: 0.02em;
    }
  `,
})
export class DeltaChipComponent {
  readonly pct = input.required<number | null>();
  readonly abs = input<number | null>(null);
  readonly goodWhen = input<GoodWhen>('down');
  readonly size = input<'sm' | 'lg'>('sm');
  /** Percentage only (the absolute change stays in the accessible name). */
  readonly compact = input(false);
  /** Nothing in the comparison period (a ranked row's `new`): reads New rather than the count change. */
  readonly isNew = input(false);

  protected readonly direction = computed<Direction | null>(() => {
    const pct = this.pct();
    if (pct === null || !Number.isFinite(pct)) return null;
    return pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
  });

  /**
   * move = a percentage change; count = a count change without a fair percentage (the API leaves
   * delta_pct null on a small base); new = nothing in the comparison period; same = no change;
   * none = no comparison at all (abs null too).
   */
  protected readonly kind = computed<'move' | 'count' | 'new' | 'same' | 'none'>(() => {
    const dir = this.direction();
    const abs = this.abs();
    if (dir === null) {
      if (abs === null || !Number.isFinite(abs)) return 'none';
      if (abs === 0) return 'same';
      return this.isNew() && abs > 0 ? 'new' : 'count';
    }
    return dir === 'flat' && (abs === null || abs === 0) ? 'same' : 'move';
  });
  protected readonly signedAbs = computed(() => signed(this.abs() ?? 0));
  protected readonly countTone = computed<Tone>(() => {
    const abs = this.abs() ?? 0;
    const goodWhen = this.goodWhen();
    if (goodWhen === 'neutral' || abs === 0) return 'neutral';
    return (abs > 0 ? 'up' : 'down') === goodWhen ? 'good' : 'bad';
  });
  protected readonly countAria = computed(() => `${signed(this.abs() ?? 0)}, too few to compare as a percentage`);

  protected readonly glyph = computed(() => ICON[this.direction() ?? 'flat']);
  protected readonly absPct = computed(() => Math.abs(this.pct() ?? 0));
  protected readonly absAbs = computed(() => Math.abs(this.abs() ?? 0));
  protected readonly sign = computed(() => {
    const abs = this.abs() ?? 0;
    return abs > 0 ? '+' : abs < 0 ? MINUS : '';
  });

  protected readonly tone = computed<Tone>(() => {
    const dir = this.direction();
    const goodWhen = this.goodWhen();
    if (goodWhen === 'neutral' || dir === 'flat' || dir === null) return 'neutral';
    return dir === goodWhen ? 'good' : 'bad';
  });

  protected readonly text = computed(() => {
    const pct = formatCount(Math.abs(this.pct() ?? 0), 'pct1');
    const abs = this.abs();
    return abs === null ? pct : `${pct} (${signed(abs)})`;
  });

  protected readonly aria = computed(() =>
    this.kind() === 'new' ? `new, ${signed(this.abs() ?? 0)}` : deltaAria(this.pct(), this.abs()),
  );
}

/** Spoken form of a delta: "up 12 percent (+10)", "no change", or "no comparison" when there is none. */
export function deltaAria(pct: number | null, abs: number | null = null): string {
  if (pct === null || !Number.isFinite(pct)) return 'no comparison';
  if (pct === 0) return 'no change';
  const lead = `${pct > 0 ? 'up' : 'down'} ${fmt1(Math.abs(pct))} percent`;
  return abs === null ? lead : `${lead} (${signed(abs)})`;
}

/** Signed thousands-separated integer: +10, -1,234, 0. */
export function signed(n: number): string {
  if (n > 0) return `+${fmtInt(n)}`;
  if (n < 0) return `${MINUS}${fmtInt(Math.abs(n))}`;
  return '0';
}
