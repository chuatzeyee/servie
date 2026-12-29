import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleCheck, lucideShieldCheck, lucideTriangleAlert } from '@ng-icons/lucide';
import { TicketSystemService } from '../../../core/ticket-system.service';
import { TicketsApi, apiErrorMessage } from '../data/tickets-api';
import { Gap, SourceDataset } from '../models';
import { fmtInt } from '../ui/chart-math';
import { DATASET_LABEL, gapDays, spanText } from './sources-model';

interface AckDraft {
  key: string;
  reason: string;
  busy: boolean;
  error: string;
}

const REASON_MAX = 200;
const gapKey = (g: Gap): string => `${g.dataset}|${g.from}|${g.to}`;

/** Coverage problems per dataset in words: missing recent data, gaps, acknowledgements (managers act). */
@Component({
  selector: 'app-gap-list',
  standalone: true,
  imports: [FormsModule, NgIcon],
  providers: [provideIcons({ lucideCircleCheck, lucideShieldCheck, lucideTriangleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (ds of datasets(); track ds.dataset) {
      <section class="ds" [attr.aria-label]="label(ds) + ' coverage'">
        <h3>{{ label(ds) }} <span class="span">{{ ds.first ? span(ds.first, ds.last) : 'Never uploaded' }}</span></h3>
        <ul>
          @if (ds.missing_since) {
            <li class="warn">
              <ng-icon name="lucideTriangleAlert" size="16" aria-hidden="true" />
              <span class="text">No {{ label(ds).toLowerCase() }} since {{ span(ds.missing_since, ds.missing_since) }}
                @if (ds.stale_days !== null) {<span class="muted"> ({{ fmt(ds.stale_days) }} days behind)</span>}.
                Upload the latest export.</span>
            </li>
          }
          @for (g of ds.gaps; track g.from) {
            <li [class.acked]="g.acknowledged">
              <ng-icon [name]="g.acknowledged ? 'lucideShieldCheck' : 'lucideTriangleAlert'" size="16" aria-hidden="true" />
              <span class="text">
                No tickets {{ span(g.from, g.to) }} <span class="muted">({{ fmt(days(g)) }} days)</span>
                @if (g.acknowledged) {<span class="reason">Acknowledged: {{ g.reason || 'no reason given' }}</span>}
              </span>
              @if (isManager()) {
                @if (g.acknowledged) {
                  <button type="button" class="btn btn-sm btn-ghost act" [disabled]="busyKey() === key(g)" (click)="unack(g)">Remove acknowledgement</button>
                } @else if (draft()?.key !== key(g)) {
                  <button type="button" class="btn btn-sm act" (click)="startAck(g)">Acknowledge gap</button>
                }
              }
            </li>
            @if (draft(); as d) {
              @if (d.key === key(g)) {
                <li class="form enter">
                  <form (ngSubmit)="saveAck(g)">
                    <label class="visually-hidden" [for]="'reason-' + key(g)">Reason</label>
                    <input #reason class="input" [id]="'reason-' + key(g)" name="reason" [maxlength]="reasonMax" required
                      [placeholder]="'Why is there no data? e.g. before the ' + (ticketSystem.named() ? ticketSystem.name() + ' ' : '') + 'rollout'"
                      [ngModel]="d.reason" (ngModelChange)="setReason($event)" />
                    <button type="submit" class="btn btn-primary" [disabled]="d.busy || !d.reason.trim()">
                      {{ d.busy ? 'Saving...' : 'Acknowledge' }}</button>
                    <button type="button" class="btn btn-ghost" [disabled]="d.busy" (click)="draft.set(null)">Cancel</button>
                  </form>
                  <p class="hint">Acknowledged gaps turn grey and stop warning everyone. Shared with all users.</p>
                  @if (d.error) {<p class="error" role="alert">{{ d.error }}</p>}
                </li>
              }
            }
          }
          @if (!ds.missing_since && !ds.gaps.length && ds.first) {
            <li class="ok"><ng-icon name="lucideCircleCheck" size="16" aria-hidden="true" /><span class="text">Continuous coverage, up to date.</span></li>
          }
        </ul>
      </section>
    }
    @if (error()) {<p class="error" role="alert">{{ error() }}</p>}
  `,
  styles: `
    :host { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(460px, 100%), 1fr)); gap: var(--s4); }
    .ds { min-width: 0; }
    h3 { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px var(--s2); font-size: var(--t-body); font-weight: 600; letter-spacing: 0; }
    .span { color: var(--ink-3); font-size: var(--t-small); font-weight: 400; }
    ul { display: flex; flex-direction: column; gap: 4px; margin: var(--s2) 0 0; padding: 0; list-style: none; }
    li {
      display: flex; flex-wrap: wrap; align-items: center; gap: var(--s1) var(--s2); min-height: 44px; padding: 8px 8px 8px 12px;
      border-radius: var(--r2); background: var(--inset); font-size: var(--t-small);
    }
    li > ng-icon { flex: none; align-self: flex-start; margin-top: 1px; color: var(--warn); }
    li.acked > ng-icon { color: var(--ink-3); }
    li.ok > ng-icon { color: var(--ok); }
    li.warn { background: color-mix(in srgb, var(--warn) 10%, var(--inset)); }
    .text { flex: 1 1 220px; min-width: 0; color: var(--ink-2); line-height: 1.45; }
    .muted { color: var(--ink-3); }
    .reason { display: block; color: var(--ink-3); font-style: italic; }
    .act { flex: none; margin-left: auto; }
    li.form { display: block; padding: var(--s3); }
    form { display: flex; flex-wrap: wrap; gap: var(--s2); }
    form .input {
      flex: 1 1 240px; width: auto; height: var(--ta-ctl-h); padding: 0 12px; border-radius: var(--ta-ctl-r); font-size: var(--t-small);
    }
    .hint { margin: var(--s1) 0 0; color: var(--ink-3); font-size: 12.5px; }
    .error { margin: var(--s1) 0 0; color: var(--danger); font-size: var(--t-small); }
  `,
})
export class GapListComponent {
  protected readonly ticketSystem = inject(TicketSystemService);
  readonly datasets = input.required<SourceDataset[]>();
  readonly isManager = input(false);
  /** Emits after an acknowledgement is added or removed. */
  readonly changed = output<void>();

  private readonly api = inject(TicketsApi);
  protected readonly draft = signal<AckDraft | null>(null);
  protected readonly busyKey = signal('');
  protected readonly error = signal('');
  protected readonly reasonMax = REASON_MAX;
  protected readonly fmt = fmtInt;
  protected readonly span = spanText;
  protected readonly days = gapDays;
  protected readonly key = gapKey;
  protected readonly label = (ds: SourceDataset): string => DATASET_LABEL[ds.dataset];
  private readonly reasonInput = viewChild<ElementRef<HTMLInputElement>>('reason');

  constructor() {
    // the reason field appears on demand: move focus into it
    effect(() => this.reasonInput()?.nativeElement.focus());
  }

  protected startAck(g: Gap): void {
    this.error.set('');
    this.draft.set({ key: gapKey(g), reason: '', busy: false, error: '' });
  }

  protected setReason(reason: string): void {
    this.draft.update((d) => (d ? { ...d, reason, error: '' } : d));
  }

  protected saveAck(g: Gap): void {
    const d = this.draft();
    const reason = d?.reason.trim() ?? '';
    if (!d || !reason || d.busy) return;
    this.draft.set({ ...d, busy: true });
    this.api.ackGap({ dataset: g.dataset, date_from: g.from, date_to: g.to, reason }).subscribe({
      next: () => {
        this.draft.set(null);
        this.changed.emit();
      },
      error: (e: unknown) => this.draft.set({ ...d, busy: false, error: apiErrorMessage(e, 'Could not acknowledge the gap.') }),
    });
  }

  protected unack(g: Gap): void {
    if (g.ack_id === null) return;
    this.busyKey.set(gapKey(g));
    this.error.set('');
    this.api.unackGap(g.ack_id).subscribe({
      next: () => {
        this.busyKey.set('');
        this.changed.emit();
      },
      error: (e: unknown) => {
        this.busyKey.set('');
        this.error.set(apiErrorMessage(e, 'Could not remove the acknowledgement.'));
      },
    });
  }
}
