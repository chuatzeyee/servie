import { ChangeDetectionStrategy, Component, inject, model, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideArrowRight, lucideCircleCheck, lucideX } from '@ng-icons/lucide';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { ReclassifyResult } from '../models';
import { fmtInt } from '../ui/chart-math';
import { ConfirmDialogComponent } from './confirm-dialog.component';
import { reclassifySummary } from './rules-model';

const SHOWN_MOVES = 6;

/** Sticky "Rules changed, Apply to all tickets" bar, then confirm, Re-classify, and the result summary in its place. */
@Component({
  selector: 'app-apply-bar',
  standalone: true,
  imports: [NgIcon, ConfirmDialogComponent],
  providers: [provideIcons({ lucideArrowRight, lucideCircleCheck, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pending()) {
      <div class="bar enter" role="region" aria-label="Unapplied rule changes">
        <p class="text"><strong>Rules changed.</strong><span class="why"> Tickets keep their old labels until you apply the rules.</span></p>
        <button type="button" class="btn btn-primary" (click)="confirming.set(true)">Apply to all tickets</button>
      </div>
    } @else {
    @if (result(); as r) {
      <div class="bar done enter" role="status">
        <ng-icon class="ok" name="lucideCircleCheck" size="18" aria-hidden="true" />
        <div class="text">
          <p><strong>Rules applied.</strong> {{ summary(r) }}</p>
          @if (r.moves.length) {
            <ul class="moves" aria-label="Largest label changes">
              @for (m of r.moves.slice(0, shownMoves); track m.from + m.to) {
                <li>{{ m.from }}<ng-icon name="lucideArrowRight" size="12" aria-label="to" />{{ m.to }}<span class="n">{{ fmt(m.count) }}</span></li>
              }
            </ul>
          }
        </div>
        <button type="button" class="icon-btn dismiss" aria-label="Dismiss" (click)="result.set(null)"><ng-icon name="lucideX" size="16" /></button>
      </div>
    }
    }

    <app-settings-confirm [open]="confirming()" title="Apply the rules to all tickets?" confirmLabel="Apply to all tickets"
      busyLabel="Applying..." [busy]="busy()" [error]="error()" (confirmed)="apply()" (cancelled)="cancel()">
      <p>Every ticket is classified again with the rules that are on. Labels set by AI or by hand stay. This can take a few seconds.</p>
    </app-settings-confirm>
  `,
  styles: `
    :host { position: sticky; bottom: var(--s4); z-index: 15; display: block; }
    .bar {
      display: flex; align-items: center; gap: var(--s3); padding: var(--s3) var(--s3) var(--s3) var(--s4);
      border: 1px solid var(--duty); border-radius: var(--r3);
      background: color-mix(in srgb, var(--raise) 94%, var(--duty)); box-shadow: 0 12px 36px rgba(0, 0, 0, 0.45);
    }
    .bar.done { align-items: flex-start; border-color: color-mix(in srgb, var(--ok) 55%, transparent); background: color-mix(in srgb, var(--ok) 8%, var(--raise)); }
    .text { flex: 1; min-width: 0; margin: 0; color: var(--ink-2); font-size: var(--t-small); line-height: 1.5; }
    .text p { margin: 0; }
    strong { color: var(--ink); font-weight: 600; }
    .ok { flex: none; margin-top: 2px; color: var(--ok); }
    .moves { display: flex; flex-wrap: wrap; gap: 2px var(--s4); margin: 4px 0 0; padding: 0; list-style: none; color: var(--ink-2); }
    .moves li { display: inline-flex; align-items: center; gap: 5px; }
    .moves ng-icon { color: var(--ink-3); }
    .n { margin-left: 2px; color: var(--ink); font-family: var(--font-mono); font-weight: 600; }
    .btn { flex: none; }
    .dismiss { flex: none; border-color: transparent; background: transparent; }
    @media (max-width: 600px) {
      .bar { padding: var(--s2) var(--s2) var(--s2) var(--s3); }
      .bar.done { flex-wrap: wrap; }
      .why { display: none; }
    }
  `,
})
export class ApplyBarComponent {
  /** Rules were edited and not yet applied to the stored tickets. */
  readonly pending = model(false);
  /** Emits after a successful Re-classify. */
  readonly applied = output<ReclassifyResult>();

  private readonly api = inject(TicketsApi);
  protected readonly confirming = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly result = signal<ReclassifyResult | null>(null);
  protected readonly shownMoves = SHOWN_MOVES;
  protected readonly fmt = fmtInt;
  protected readonly summary = reclassifySummary;

  protected cancel(): void {
    this.confirming.set(false);
    this.error.set('');
  }

  protected apply(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.api.reclassify().subscribe({
      next: (r) => {
        this.busy.set(false);
        this.confirming.set(false);
        this.result.set(r);
        this.pending.set(false);
        this.applied.emit(r);
      },
      error: (e: unknown) => {
        this.busy.set(false);
        this.error.set(apiErrorMessage(e, 'Could not apply the rules.'));
      },
    });
  }
}
