import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDatabase } from '@ng-icons/lucide';
import { Dataset, SourceDataset, Sources } from '../models';
import { accountedThrough } from '../state/coverage';
import { daysBetween, formatDay, latestCompleteWeek, parseIso } from '../state/period';
import { COMPACT_QUERY, DUR, mediaSignal, prefersReducedMotion } from './motion';
import { SheetComponent } from './sheet.component';

/**
 * ok = covers the last complete week; behind = last week missing; stale = > 14 days old or never uploaded.
 * Judged on the accounted day (walk-ups through Friday cover the weekend); the chip shows the raw last day.
 */
export type Freshness = 'ok' | 'behind' | 'stale';

export const DATASET_LABEL: Readonly<Record<Dataset, string>> = {
  interaction: 'Walk-ups',
  incident: 'Incidents',
};

const DATASETS: readonly Dataset[] = ['interaction', 'incident'];
const STALE_AFTER_DAYS = 14;

export function freshnessOf(dataset: Dataset, last: string | null, today: Date): Freshness {
  if (!last) return 'stale';
  const lastDay = accountedThrough(dataset, last.slice(0, 10))!;
  if (daysBetween(parseIso(lastDay), today) > STALE_AFTER_DAYS) return 'stale';
  return lastDay >= latestCompleteWeek(today, null).to ? 'ok' : 'behind';
}

interface FreshnessRow {
  dataset: Dataset;
  label: string;
  status: Freshness;
  through: string;
  detail: string;
  gaps: string[];
}

const STATUS_TEXT: Record<Freshness, string> = {
  ok: 'up to date',
  behind: 'last week missing',
  stale: 'stale',
};

function toRow(dataset: Dataset, src: SourceDataset | undefined, today: Date): FreshnessRow {
  const last = src?.last ?? null;
  const status = freshnessOf(dataset, last, today);
  const gaps = (src?.gaps ?? [])
    .filter((g) => !g.acknowledged)
    .map((g) => `No data ${formatDay(g.from, false)} to ${formatDay(g.to)}`);
  return {
    dataset,
    label: DATASET_LABEL[dataset],
    status,
    through: last ? formatDay(last, false) : 'none',
    detail: last
      ? `Through ${formatDay(last)}, ${(src?.rows ?? 0).toLocaleString('en-GB')} tickets, ${STATUS_TEXT[status]}`
      : 'Nothing uploaded yet',
    gaps,
  };
}

/**
 * Top-bar chip: how fresh each dataset is, with details and a link to Data sources. Desktop shows both
 * datasets and opens a popover; tablets and phones show a round status button that opens a bottom sheet.
 */
@Component({
  selector: 'app-freshness-chip',
  standalone: true,
  imports: [NgTemplateOutlet, NgIcon, RouterLink, SheetComponent],
  providers: [provideIcons({ lucideDatabase })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:click)': 'onDocumentClick($event)',
    '(keydown.escape)': 'close()',
  },
  template: `
    @if (error()) {
      <button type="button" class="chip-btn" [class.round]="round()" (click)="retry.emit()" title="Retry loading data sources"
        aria-label="Data status unavailable. Retry">
        <span class="dot stale" aria-hidden="true"></span>@if (!round()) { Data status unavailable. Retry}
      </button>
    } @else if (!sources()) {
      <span class="chip-btn" [class.round]="round()" aria-live="polite">
        <span class="dot" aria-hidden="true"></span>@if (!round()) { Checking data}
        <span class="visually-hidden">Checking data</span>
      </span>
    } @else {
      <button
        type="button"
        class="chip-btn"
        [class.round]="round()"
        (click)="toggle()"
        aria-haspopup="dialog"
        [attr.aria-expanded]="open()"
        [attr.aria-label]="summary()"
        [title]="round() ? 'Data status' : ''"
      >
        @if (round()) {
          <ng-icon name="lucideDatabase" size="17" aria-hidden="true" />
          <span class="dot badge" [class]="worst()" aria-hidden="true"></span>
        } @else {
          @for (r of rows(); track r.dataset) {
            <span class="item">
              <span class="dot" [class]="r.status" aria-hidden="true"></span>
              <span class="name">{{ r.label }}</span>
              <span class="mono">{{ r.through }}</span>
            </span>
          }
        }
      </button>
      @if (!compact() && (open() || closing())) {
        <div class="pop" [class.out]="closing()" role="dialog" aria-label="Data freshness">
          <ng-container [ngTemplateOutlet]="details" />
        </div>
      }
      @if (compact()) {
        <tk-sheet title="Data status" [open]="open()" (closed)="close()">
          <ng-container [ngTemplateOutlet]="details" />
        </tk-sheet>
      }
    }

    <ng-template #details>
      <div class="details">
        @for (r of rows(); track r.dataset) {
          <div class="row">
            <span class="dot" [class]="r.status" aria-hidden="true"></span>
            <div>
              <div class="row-title">{{ r.label }}</div>
              <div class="row-detail">{{ r.detail }}</div>
              @for (g of r.gaps; track g) {
                <div class="row-gap">{{ g }}</div>
              }
            </div>
          </div>
        }
        <a class="manage" routerLink="/tickets/settings" [queryParams]="{ section: 'sources' }" (click)="close()">
          Manage data sources
        </a>
      </div>
    </ng-template>
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    .chip-btn {
      display: inline-flex; align-items: center; gap: var(--s3); height: var(--ta-ctl-h); padding: 0 var(--s3);
      border-radius: 999px; border: 1px solid var(--line); background: var(--raise);
      color: var(--ink-2); font: inherit; font-size: var(--t-small); line-height: 1; cursor: pointer; white-space: nowrap;
      box-shadow: var(--neu-key);
      transition: border-color var(--dur-1) var(--ease-out), color var(--dur-1) var(--ease-out), background var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .chip-btn.round { justify-content: center; width: var(--ta-ctl-h); padding: 0; }
    .chip-btn ng-icon { transition: transform var(--dur-2) var(--ease-key); }
    button.chip-btn:active { transform: scale(0.96); box-shadow: var(--neu-pressed); transition-duration: 60ms; }
    .chip-btn[aria-expanded='true'] { background: var(--well); box-shadow: var(--neu-pressed); }
    .chip-btn:focus-visible, .manage:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .item { display: inline-flex; align-items: baseline; gap: 6px; }
    .item .dot { align-self: center; }
    .name { color: var(--ink-3); }
    .mono { color: var(--ink); }
    .chip-btn.round { position: relative; color: var(--ink-2); }
    .dot.badge { position: absolute; top: 7px; right: 7px; width: 9px; height: 9px; box-shadow: 0 0 0 2px var(--raise); }
    .dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--ink-3); }
    .dot.ok { background: var(--ok); }
    .dot.behind { background: var(--warn); }
    .dot.stale { background: var(--danger); }
    .pop {
      position: absolute; top: calc(100% + 6px); right: 0; z-index: 30; width: 340px; padding: var(--s3);
      border-radius: var(--r2); border: 1px solid var(--line-strong); background: var(--raise);
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
      transform-origin: top right; animation: pop-in var(--dur-1) var(--ease-out) backwards;
    }
    .pop.out { animation: pop-out var(--dur-1) var(--ease-in-out) both; pointer-events: none; }
    @keyframes pop-in { from { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    @keyframes pop-out { to { opacity: 0; transform: translateY(-4px) scale(0.98); } }
    .details { display: grid; gap: var(--s3); }
    .row { display: grid; grid-template-columns: 8px 1fr; gap: var(--s2); align-items: start; }
    .row .dot { margin-top: 7px; }
    .row-title { font-weight: 600; font-size: var(--t-body); }
    .row-detail, .row-gap { font-size: var(--t-small); color: var(--ink-2); line-height: 1.45; }
    .row-gap { color: var(--warn); }
    .manage { font-size: var(--t-small); font-weight: 600; color: var(--duty-hover); }
    @media (hover: hover) {
      .chip-btn:hover { border-color: var(--line-strong); color: var(--ink); }
      button.chip-btn:hover:not([aria-expanded='true']) { transform: translateY(-1px); }
      button.chip-btn:active:hover { transform: scale(0.96); }
      .chip-btn:hover ng-icon { transform: scale(1.1); }
    }
    @media (pointer: coarse) { .manage { display: inline-flex; align-items: center; min-height: 44px; } }
    @media (prefers-reduced-motion: reduce) { .pop { animation: none; } .pop.out { animation: pop-out 1ms both; } }
  `,
})
export class FreshnessChipComponent {
  readonly sources = input<Sources | null>(null);
  readonly error = input<string | null>(null);
  readonly today = input.required<Date>();
  readonly retry = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly open = signal(false);
  protected readonly closing = signal(false);
  /** Sheet instead of popover (tablets and phones). */
  protected readonly compact = mediaSignal(COMPACT_QUERY);
  /** No room beside the tabs for the datasets' names and days: one round button, which says them when it opens. */
  readonly narrow = input(false);
  private readonly small = mediaSignal('(max-width: 1300px)');
  protected readonly round = computed(() => this.small() || this.narrow());
  private closeTimer: ReturnType<typeof setTimeout> | null = null;

  protected readonly rows = computed(() =>
    DATASETS.map((d) =>
      toRow(
        d,
        this.sources()?.datasets.find((s) => s.dataset === d),
        this.today(),
      ),
    ),
  );
  /** The least fresh dataset's status, for the compact badge. */
  protected readonly worst = computed<Freshness>(() => {
    const order: Freshness[] = ['stale', 'behind', 'ok'];
    return order.find((f) => this.rows().some((r) => r.status === f)) ?? 'ok';
  });
  protected readonly summary = computed(
    () => 'Data freshness: ' + this.rows().map((r) => `${r.label} ${r.detail}`).join('; '),
  );

  protected toggle(): void {
    if (this.open()) {
      this.close();
      return;
    }
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.closeTimer = null;
    this.closing.set(false);
    this.open.set(true);
  }

  protected close(): void {
    if (!this.open()) return;
    this.open.set(false);
    if (this.compact() || prefersReducedMotion()) return;
    this.closing.set(true);
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null;
      this.closing.set(false);
    }, DUR[1]); // .pop.out runs for var(--dur-1)
  }

  protected onDocumentClick(event: MouseEvent): void {
    // the compact sheet closes through its own scrim
    if (this.compact() || !this.open()) return;
    if (!this.host.nativeElement.contains(event.target as Node)) this.close();
  }
}
