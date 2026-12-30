import { A11yModule } from '@angular/cdk/a11y';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, OnInit, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload, lucideX } from '@ng-icons/lucide';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import { StocktakeSession, Variance } from '../../core/models';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';
import { SHEET_STYLES } from '../shared/sheet';
import { SkeletonComponent } from '../shared/skeleton.component';
import { StocktakeItemsComponent } from './stocktake-items.component';
import { quarterLabel, quarterOf, resultCsv } from './stocktake-model';

/** The result of one count: how much was sighted, what is missing, and the list to take away. */
@Component({
  selector: 'app-stocktake-result',
  standalone: true,
  animations: [SHEET_LEAVE],
  imports: [A11yModule, DatePipe, NgIcon, SheetDragDirective, SkeletonComponent, StocktakeItemsComponent],
  providers: [provideIcons({ lucideDownload, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[@sheet]': '', '(document:keydown.escape)': 'close.emit()' },
  template: `
    <div class="scrim" (click)="close.emit()"></div>
    <div class="sheet side" role="dialog" aria-modal="true" aria-labelledby="str-title" cdkTrapFocus cdkTrapFocusAutoCapture appSheetDrag (dismiss)="close.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <div>
          <h2 id="str-title">{{ session().warehouse.name }}</h2>
          <p class="when">{{ label(session().quarter) }},
            @if (session().closed_at) {finished {{ session().closed_at | date: 'd MMM y, HH:mm' }}} @else {in progress since {{ session().started_at | date: 'd MMM y' }}}</p>
        </div>
        <button type="button" class="sheet-x" (click)="close.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>
      @if (variance(); as v) {
        <div class="sum">
          <p class="big"><b>{{ v.total_sighted }}</b> of {{ v.total_expected }} sighted</p>
          <p class="note">This compares the count with what's in the warehouse today, so assets that came or left since then change the result.</p>
        </div>
        <app-stocktake-items class="items" [variance]="v" />
        @if (error()) {<p class="err" role="alert">{{ error() }}</p>}
        <div class="acts">
          <button type="button" class="btn btn-lg" (click)="download(v)"><ng-icon name="lucideDownload" size="16" aria-hidden="true" />Download the list</button>
          @if (mayRepeat()) {
            <button type="button" class="btn btn-lg btn-ghost" [disabled]="busy()" (click)="again()">{{ busy() ? 'Starting' : 'Count again' }}</button>
          }
        </div>
      } @else if (failed()) {
        <p class="err" role="alert">The result did not load.</p>
        <button type="button" class="btn" (click)="load()">Try again</button>
      } @else {
        <app-skeleton [count]="4" [height]="56" />
      }
    </div>
  `,
  styles: [SHEET_STYLES, `
    .when, .note { margin: 3px 0 0; color: var(--ink-3); font-size: 14px; line-height: 1.45; }
    .big { margin: 0; color: var(--ink-2); font-size: 17px; }
    .big b { margin-right: 4px; color: var(--ink); font-family: var(--font-figure); font-size: 48px; font-weight: var(--w-figure); line-height: 1; font-variant-numeric: tabular-nums; }
    .items { --items-x: var(--s5); flex: none; margin-inline: calc(-1 * var(--s5)); border-block: 1px solid var(--line-soft); }
    .err { margin: 0; color: var(--danger); font-size: 14px; }
    .acts { position: sticky; bottom: calc(-1 * var(--s5)); display: flex; gap: var(--s2); margin: auto calc(-1 * var(--s5)) calc(-1 * var(--s5)); padding: var(--s3) var(--s5); border-top: 1px solid var(--line); background: var(--panel); }
    .acts .btn:first-child { flex: 1 1 auto; }
    @media (max-width: 600px) {
      .items { --items-x: var(--s4); margin-inline: calc(-1 * var(--s4)); }
      .acts { bottom: calc(-1 * (var(--s4) + env(safe-area-inset-bottom))); margin: auto calc(-1 * var(--s4)) calc(-1 * (var(--s4) + env(safe-area-inset-bottom))); padding: var(--s3) var(--s4) calc(var(--s3) + env(safe-area-inset-bottom)); }
    }
  `],
})
export class StocktakeResultComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  readonly session = input.required<StocktakeSession>();
  readonly close = output<void>();
  /** The same warehouse is counted once more. */
  readonly begin = output<StocktakeSession>();

  protected readonly label = quarterLabel;
  readonly variance = signal<Variance | null>(null);
  protected readonly failed = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  ngOnInit(): void {
    this.load();
  }

  protected load(): void {
    this.failed.set(false);
    this.api.get<Variance>(`/stocktake/sessions/${this.session().id}/variance`).subscribe({
      next: (v) => this.variance.set(v),
      error: () => this.failed.set(true),
    });
  }

  protected mayRepeat(): boolean {
    const s = this.session();
    return !!s.closed_at && s.quarter === quarterOf(new Date()) && this.auth.can('stocktake', 'edit');
  }

  protected async again(): Promise<void> {
    const s = this.session();
    this.busy.set(true);
    this.error.set('');
    try {
      this.begin.emit(await firstValueFrom(
        this.api.post<StocktakeSession>('/stocktake/sessions', { warehouse_id: s.warehouse.id, quarter: s.quarter }),
      ));
    } catch (e: unknown) {
      const detail = e instanceof HttpErrorResponse ? e.error?.detail : null;
      this.error.set(typeof detail === 'string' ? detail : 'The count did not start. Try again.');
    } finally {
      this.busy.set(false);
    }
  }

  protected download(v: Variance): void {
    const url = URL.createObjectURL(new Blob(['\ufeff', resultCsv(v)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `stocktake-${this.session().quarter}-${this.session().warehouse.name.replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
