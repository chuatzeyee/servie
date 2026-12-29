import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideActivity,
  lucideCalendarDays,
  lucideChevronRight,
  lucideCloudOff,
  lucideGauge,
  lucideSparkles,
  lucideTags,
  lucideTarget,
  lucideTrendingDown,
  lucideTrendingUp,
} from '@ng-icons/lucide';
import { Finding, FindingKind, TicketFilters } from '../models';

const ICON: Record<FindingKind, string> = {
  stale: 'lucideCloudOff',
  normal: 'lucideGauge',
  volume: 'lucideActivity',
  riser: 'lucideTrendingUp',
  faller: 'lucideTrendingDown',
  new: 'lucideSparkles',
  busiest_day: 'lucideCalendarDays',
  concentration: 'lucideTarget',
  quality: 'lucideTags',
};

/** Findings about the period as a whole: they open Explore unfiltered rather than sit inert in the list. */
const WHOLE_PERIOD = new Set<FindingKind>(['volume', 'normal']);

/** "What changed": ranked findings; a finding with a filter opens Explore narrowed to it. */
@Component({
  selector: 'app-brief-findings',
  standalone: true,
  imports: [NgIcon, NgTemplateOutlet],
  providers: [
    provideIcons({
      lucideActivity, lucideCalendarDays, lucideChevronRight, lucideCloudOff, lucideGauge,
      lucideSparkles, lucideTags, lucideTarget, lucideTrendingDown, lucideTrendingUp,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (findings().length) {
      <ol>
        @for (f of findings(); track f.id; let i = $index) {
          <li [class]="f.severity + ' enter'" [style.--i]="i">
            @if (target(f); as filter) {
              <button type="button" class="row" (click)="pick.emit(filter)"
                [attr.aria-label]="f.text + '. Open in Explore'">
                <ng-container *ngTemplateOutlet="body; context: { $implicit: f }" />
                <ng-icon class="go" name="lucideChevronRight" size="18" aria-hidden="true" />
              </button>
            } @else {
              <div class="row">
                <ng-container *ngTemplateOutlet="body; context: { $implicit: f }" />
              </div>
            }
          </li>
        }
      </ol>
    } @else {
      <p class="none">Nothing unusual this period.</p>
    }
    <ng-template #body let-f>
      <span class="icon" aria-hidden="true"><ng-icon [name]="icon(f.kind)" size="18" /></span>
      <span class="text">{{ f.text }}</span>
    </ng-template>
  `,
  styles: `
    /* rows share the card's height so the list ends with the KPI column; the list bleeds into the card
       padding so row text lines up with the card title while hover fills reach the edges */
    :host { display: flex; flex-direction: column; flex: 1 1 auto; }
    ol { flex: 1 1 auto; display: flex; flex-direction: column; margin: 0 calc(-1 * var(--s2)); padding: 0; list-style: none; }
    li { display: flex; flex: 1 1 auto; max-height: 112px; }
    li + li { border-top: 1px solid var(--line-soft); }
    .row {
      display: flex; align-items: center; gap: var(--s3); width: 100%; padding: 12px var(--s2);
      border: 0; border-radius: var(--r1); background: transparent; color: var(--ink); text-align: left;
      font: inherit; font-size: var(--t-body); line-height: 1.4;
    }
    button.row {
      cursor: pointer;
      transition: background var(--dur-1, 140ms) var(--ease-out, ease-out), transform var(--dur-1, 140ms) var(--ease-out, ease-out);
    }
    @media (hover: hover) {
      button.row:hover { background: var(--raise); }
      button.row:hover .go { color: var(--ink); transform: translateX(2px); }
    }
    button.row:active { background: var(--raise); transform: scale(0.99); }
    button.row:focus-visible { outline: 2px solid var(--duty); outline-offset: -2px; }
    .icon {
      flex: none; display: inline-grid; place-items: center; width: 34px; height: 34px; border-radius: var(--r1);
      background: var(--raise); color: var(--ink-3);
    }
    .notable .icon { background: var(--duty-tint); color: var(--duty-hover); }
    .warn .icon { background: var(--amber-tint); color: var(--warn); }
    .warn .text { color: var(--warn); }
    .text { flex: 1; min-width: 0; }
    .go { flex: none; color: var(--ink-3); transition: transform var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out); }
    .none { margin: 0; padding: var(--s3) 0; color: var(--ink-3); font-size: var(--t-body); }
    @media (pointer: coarse) { .row { min-height: 44px; } }
  `,
})
export class FindingsComponent {
  readonly findings = input.required<Finding[]>();
  readonly pick = output<TicketFilters>();

  /** Where a finding leads: its own filter, or the whole period in Explore for volume-level findings. */
  protected target(f: Finding): TicketFilters | null {
    return f.filter ?? (WHOLE_PERIOD.has(f.kind) ? {} : null);
  }

  protected icon(kind: FindingKind): string {
    return ICON[kind];
  }
}
