import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Dataset, Sources } from '../tickets/models';
import { formatDay } from '../tickets/state/period';
import { DATASET_LABEL, Freshness, freshnessOf } from '../tickets/ui/freshness-chip.component';
import { COMPACT_QUERY, mediaSignal } from '../tickets/ui/motion';
import { SheetComponent } from '../tickets/ui/sheet.component';
import { dataLine } from './editorial-model';

const DATASETS: readonly Dataset[] = ['interaction', 'incident'];
const STATUS_TEXT: Record<Freshness, string> = { ok: 'up to date', behind: 'last week missing', stale: 'out of date' };
const WORST_FIRST: readonly Freshness[] = ['stale', 'behind', 'ok'];

/**
 * Home's quiet data line ('Data to 5 Oct'): a dot coloured by the least fresh upload, opening the per-dataset
 * details in a popover (a bottom sheet on tablets and phones), with the way to data sources.
 */
@Component({
  selector: 'app-home-freshness',
  standalone: true,
  imports: [NgTemplateOutlet, RouterLink, SheetComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:click)': 'onDocumentClick($event)', '(keydown.escape)': 'close()' },
  template: `
    @if (error()) {
      <button type="button" class="fresh" (click)="retry.emit()"><i class="dot stale" aria-hidden="true"></i>Data status didn't load. Retry</button>
    } @else if (!sources()) {
      <span class="fresh" role="status"><i class="dot" aria-hidden="true"></i>Checking data</span>
    } @else {
      <button type="button" class="fresh" aria-haspopup="dialog" [attr.aria-expanded]="open()" [attr.aria-label]="aria()" (click)="toggle()">
        <i class="dot" [class]="worst()" aria-hidden="true"></i>{{ line() }}
      </button>
      @if (open() && !compact()) {
        <div class="pop" role="dialog" aria-label="Data freshness"><ng-container *ngTemplateOutlet="details" /></div>
      }
      @if (compact()) {
        <tk-sheet title="Data status" [open]="open()" (closed)="close()"><ng-container *ngTemplateOutlet="details" /></tk-sheet>
      }
    }

    <ng-template #details>
      <div class="details">
        @for (r of rows(); track r.label) {
          <div class="row">
            <i class="dot" [class]="r.status" aria-hidden="true"></i>
            <div>
              <p class="row-title">{{ r.label }}</p>
              <p class="row-detail">{{ r.detail }}</p>
              @for (g of r.gaps; track g) {<p class="row-gap">{{ g }}</p>}
            </div>
          </div>
        }
        <a class="manage" routerLink="/tickets/settings" [queryParams]="sourcesParams" (click)="close()">Upload or manage data sources</a>
      </div>
    </ng-template>
  `,
  styles: `
    :host { position: relative; display: inline-flex; }
    p { margin: 0; }
    .fresh {
      display: inline-flex; align-items: center; gap: var(--s1); min-height: 32px; padding: 0; border: 0; background: none;
      color: var(--ink-3); font: inherit; font-size: var(--t-small); line-height: 1.45; white-space: nowrap; cursor: pointer;
      transition: color var(--dur-1) var(--ease-out);
    }
    span.fresh { cursor: default; }
    .fresh:focus-visible, .manage:focus-visible { border-radius: var(--r1); }
    .dot { flex: none; width: 6px; height: 6px; border-radius: 50%; background: var(--ink-3); }
    .dot.ok { background: var(--ok); }
    .dot.behind { background: var(--warn); }
    .dot.stale { background: var(--danger); }
    .pop {
      position: absolute; top: calc(100% + 6px); right: 0; z-index: var(--z-popover); width: 340px; padding: var(--s3);
      border-radius: var(--r2); border: 1px solid var(--line-strong); background: var(--raise);
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45); transform-origin: top right;
      animation: pop-in var(--dur-1) var(--ease-out) backwards;
    }
    .details { display: grid; gap: var(--s3); }
    .row { display: grid; grid-template-columns: 8px 1fr; gap: var(--s2); align-items: start; }
    .row .dot { width: 8px; height: 8px; margin-top: 7px; }
    .row-title { color: var(--ink); font-size: var(--t-body); font-weight: 600; }
    .row-detail, .row-gap { color: var(--ink-2); font-size: var(--t-small); line-height: 1.45; }
    .row-gap { color: var(--warn); }
    .manage { color: var(--duty-hover); font-size: var(--t-small); font-weight: 600; }
    @media (hover: hover) { .fresh:hover { color: var(--ink); } }
    @media (pointer: coarse) {
      .fresh { min-height: 44px; }
      .manage { display: inline-flex; align-items: center; min-height: 44px; }
    }
  `,
})
export class HomeFreshnessComponent {
  readonly sources = input<Sources | null>(null);
  readonly error = input<string | null>(null);
  readonly today = input.required<Date>();
  readonly retry = output<void>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly open = signal(false);
  /** Bottom sheet instead of a popover on tablets and phones, as the app's freshness chip does. */
  protected readonly compact = mediaSignal(COMPACT_QUERY);
  protected readonly sourcesParams = { section: 'sources' };

  protected readonly line = computed(() => dataLine(this.sources()));
  protected readonly rows = computed(() =>
    DATASETS.map((dataset) => {
      const src = this.sources()?.datasets.find((d) => d.dataset === dataset);
      const last = src?.last ?? null;
      const status = freshnessOf(dataset, last, this.today());
      return {
        label: DATASET_LABEL[dataset],
        status,
        detail: last ? `Up to ${formatDay(last.slice(0, 10))}, ${(src?.rows ?? 0).toLocaleString('en-US')} tickets, ${STATUS_TEXT[status]}` : 'Nothing uploaded yet',
        gaps: (src?.gaps ?? []).filter((g) => !g.acknowledged).map((g) => `No data ${formatDay(g.from, false)} to ${formatDay(g.to)}`),
      };
    }),
  );
  protected readonly worst = computed<Freshness>(() => WORST_FIRST.find((f) => this.rows().some((r) => r.status === f)) ?? 'ok');
  protected readonly aria = computed(() => `Data freshness: ${this.rows().map((r) => `${r.label} ${r.detail}`).join('; ')}`);

  protected toggle(): void {
    this.open.update((o) => !o);
  }

  protected close(): void {
    this.open.set(false);
  }

  protected onDocumentClick(event: MouseEvent): void {
    // the compact sheet closes through its own scrim
    if (this.compact() || !this.open()) return;
    if (!this.host.nativeElement.contains(event.target as Node)) this.close();
  }
}
