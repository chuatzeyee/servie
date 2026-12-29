import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronLeft, lucideChevronRight, lucideChevronsLeft, lucideChevronsRight } from '@ng-icons/lucide';
import { fmtInt } from '../ui/chart-math';
import { SegmentOption, SegmentedComponent } from '../ui/segmented.component';

export const PAGE_SIZES: readonly number[] = [25, 50, 100];

/**
 * "1-50 of 1,234" with first/previous/next/last and a page-size switch; used above and below the table.
 * In a narrow results card it becomes a full-width bar: previous and next at the ends, the range centred.
 */
@Component({
  selector: 'app-explore-pager',
  standalone: true,
  imports: [NgIcon, SegmentedComponent],
  providers: [provideIcons({ lucideChevronLeft, lucideChevronRight, lucideChevronsLeft, lucideChevronsRight })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <nav class="pager" [attr.aria-label]="label()">
      <tk-segmented class="sizes" label="Tickets per page" [options]="sizes" [value]="'' + limit()" (change)="limitChange.emit(+$event)" />
      @if (pages() > 2) {
        <button type="button" class="step edge" aria-label="First page" [disabled]="page() <= 1" (click)="pageChange.emit(1)">
          <ng-icon name="lucideChevronsLeft" size="16" />
        </button>
      }
      <button type="button" class="step prev" aria-label="Previous page" [disabled]="page() <= 1" (click)="pageChange.emit(page() - 1)">
        <ng-icon name="lucideChevronLeft" size="16" />
      </button>
      <span class="range" aria-live="polite" [class.busy]="busy()">
        <span class="mono">{{ range() }}</span>
        @if (pages() > 1) {<span class="of">Page {{ page() }} of {{ fmt(pages()) }}</span>}
      </span>
      <button type="button" class="step next" aria-label="Next page" [disabled]="page() >= pages()" (click)="pageChange.emit(page() + 1)">
        <ng-icon name="lucideChevronRight" size="16" />
      </button>
      @if (pages() > 2) {
        <button type="button" class="step edge" aria-label="Last page" [disabled]="page() >= pages()" (click)="pageChange.emit(pages())">
          <ng-icon name="lucideChevronsRight" size="16" />
        </button>
      }
    </nav>
  `,
  styles: `
    :host { display: block; min-width: 0; }
    .pager { display: flex; align-items: center; gap: 4px; }
    .sizes { margin-right: var(--s3); }
    .range { display: grid; justify-items: center; min-width: 13ch; padding: 0 var(--s2); line-height: 1.25; transition: opacity var(--dur-2, 240ms) ease-out; }
    .range.busy { opacity: 0.5; transition-delay: 180ms; }
    .mono { color: var(--ink-2); font-family: var(--font-mono); font-size: var(--t-small); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .of { color: var(--ink-3); font-size: 11.5px; white-space: nowrap; }
    .step {
      display: inline-flex; align-items: center; justify-content: center; flex: none; width: var(--ta-ctl-h); height: var(--ta-ctl-h);
      border: 1px solid var(--line); border-radius: 999px; background: transparent; color: var(--ink-2); cursor: pointer;
      box-shadow: var(--neu-key);
      transition: background var(--dur-1, 140ms) var(--ease-out), border-color var(--dur-1, 140ms) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1, 140ms) var(--ease-out);
    }
    .step ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    .step:active:not(:disabled) { transform: scale(0.94); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .step:disabled { opacity: 0.35; cursor: default; box-shadow: none; }
    .step:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    @media (hover: hover) {
      .step:hover:not(:disabled) { color: var(--ink); border-color: var(--line-strong); background: var(--raise); transform: translateY(-1px); }
      .step:active:hover:not(:disabled) { transform: scale(0.94); }
      .prev:hover:not(:disabled) ng-icon { transform: translateX(-2px); }
      .next:hover:not(:disabled) ng-icon { transform: translateX(2px); }
      .edge:hover:not(:disabled) ng-icon { transform: scale(1.1); }
    }
    @media (pointer: coarse) { .step { width: 44px; height: 44px; } }
    /* narrow results card: one full-width bar, no page sizes (50 a page suits a phone) */
    @container results (max-width: 600px) {
      .sizes, .edge { display: none; }
      .range { flex: 1; }
    }
  `,
})
export class PagerComponent {
  readonly page = input.required<number>();
  readonly limit = input.required<number>();
  readonly total = input.required<number>();
  readonly label = input('Pages');
  /** The requested page is still loading: the range dims until it lands. */
  readonly busy = input(false);
  readonly pageChange = output<number>();
  readonly limitChange = output<number>();

  protected readonly fmt = fmtInt;
  protected readonly sizes: SegmentOption[] = PAGE_SIZES.map((n) => ({ value: String(n), label: String(n) }));
  protected readonly pages = computed(() => Math.max(1, Math.ceil(this.total() / Math.max(1, this.limit()))));
  protected readonly range = computed(() => {
    const total = this.total();
    if (total === 0) return '0 of 0';
    const first = (this.page() - 1) * this.limit() + 1;
    const last = Math.min(total, this.page() * this.limit());
    return first > total ? `0 of ${fmtInt(total)}` : `${fmtInt(first)}-${fmtInt(last)} of ${fmtInt(total)}`;
  });
}
