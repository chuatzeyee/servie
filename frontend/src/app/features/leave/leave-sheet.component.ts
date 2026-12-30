import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { ApiService } from '../../core/api.service';
import { SheetDragDirective } from '../../core/sheet-drag.directive';
import { SHEET_LEAVE } from '../shared/sheet-leave';
import { SHEET_STYLES } from '../shared/sheet';
import { DayPart, LeaveEntry, LeaveType, TYPE_LABEL, isoDate } from './leave-model';

interface LeaveForm {
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  day_part: DayPart;
  note: string;
}

const TYPES: LeaveType[] = ['annual', 'medical', 'planned'];

/** Report or edit one leave entry: bottom sheet on phones, centred modal on larger screens. */
@Component({
  selector: 'app-leave-sheet',
  standalone: true,
  animations: [SHEET_LEAVE],
  host: { '[@sheet]': '' },
  imports: [FormsModule, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  template: `
    <div class="scrim" (click)="closed.emit()"></div>
    <div class="sheet" role="dialog" aria-modal="true" [attr.aria-label]="title()" appSheetDrag (dismiss)="closed.emit()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <div class="sheet-head">
        <h2>{{ title() }}</h2>
        <button class="sheet-x" (click)="closed.emit()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </div>

      <div class="type-row" role="group" aria-label="Leave type">
        @for (t of types; track t) {
          <button class="type-btn" [class.on]="form.leave_type === t" [attr.aria-pressed]="form.leave_type === t" [attr.data-t]="t" (click)="form.leave_type = t">
            {{ typeLabel[t] }}
          </button>
        }
      </div>

      <div class="date-grid">
        <label>
          From
          <input class="input" type="date" [(ngModel)]="form.start_date" (ngModelChange)="syncEnd()" />
        </label>
        <label>
          To
          <input class="input" type="date" [(ngModel)]="form.end_date" [min]="form.start_date" />
        </label>
      </div>

      @if (form.start_date === form.end_date) {
        <div class="part-row enter-fade" role="group" aria-label="Part of day">
          @for (p of parts; track p.value) {
            <button class="part-btn" [class.on]="form.day_part === p.value" [attr.aria-pressed]="form.day_part === p.value" (click)="form.day_part = p.value">{{ p.label }}</button>
          }
        </div>
      }

      <input class="input note-in" [(ngModel)]="form.note" maxlength="300" placeholder="Note (optional)" aria-label="Note" />

      @if (error()) {
        <p class="alert" role="alert">{{ error() }}</p>
      }

      <div class="sheet-actions">
        <button class="btn" (click)="closed.emit()">Cancel</button>
        <button class="btn btn-primary" (click)="save()" [disabled]="saving()">
          {{ saving() ? 'Saving' : entry() ? 'Save changes' : 'Report leave' }}
        </button>
      </div>
    </div>
  `,
  styles: [
    SHEET_STYLES,
    `
      .alert { color: var(--danger); margin: 0; }
      .type-row, .part-row { display: grid; grid-template-columns: repeat(3, 1fr); gap: var(--s2); }
      .type-btn, .part-btn {
        min-height: 48px; padding: 0 8px; border-radius: var(--r2); border: 1px solid var(--line-strong);
        background: none; color: var(--ink-2); font: inherit; font-size: 15px; cursor: pointer; box-shadow: var(--neu-key);
        transition: background-color var(--dur-1, 140ms) ease-out, border-color var(--dur-1, 140ms) ease-out,
          color var(--dur-1, 140ms) ease-out, transform var(--dur-1, 140ms) ease-out, box-shadow var(--dur-2) var(--ease-out);
      }
      .type-btn:active, .part-btn:active { box-shadow: var(--neu-pressed); transform: scale(0.97); transition-duration: 60ms; }
      .part-btn { font-size: 14px; }
      /* latched: the chosen key stays in (its tint keeps the leave type's colour) */
      .type-btn.on, .part-btn.on { color: var(--ink); background: var(--duty-tint); border-color: var(--duty); box-shadow: var(--neu-latched); }
      .type-btn.on[data-t='annual'] { background: var(--green-tint); border-color: var(--green); }
      .type-btn.on[data-t='medical'] { background: var(--danger-tint); border-color: var(--danger); }
      .type-btn.on[data-t='planned'] { background: var(--amber-tint); border-color: var(--amber); }
      .date-grid { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s2); }
      .date-grid label { display: flex; flex-direction: column; gap: 4px; min-width: 0; color: var(--ink-3); font-size: 13px; }
      .date-grid input, .note-in { min-height: 48px; width: 100%; min-width: 0; }
      .sheet-actions { display: flex; justify-content: flex-end; gap: var(--s2); padding-top: var(--s2); }
      @media (hover: hover) {
        .type-btn:not(.on):hover, .part-btn:not(.on):hover { border-color: var(--ink-4); color: var(--ink); transform: translateY(-1px); }
        .type-btn:not(.on):active, .part-btn:not(.on):active { transform: scale(0.97); }
      }
      @media (max-width: 600px) { .sheet-actions .btn { flex: 1; } }
    `,
  ],
})
export class LeaveSheetComponent implements OnInit {
  private api = inject(ApiService);

  /** The entry to edit, or null to report new leave. */
  entry = input<LeaveEntry | null>(null);
  closed = output<void>();
  saved = output<void>();

  readonly types = TYPES;
  readonly typeLabel = TYPE_LABEL;
  readonly parts: { value: DayPart; label: string }[] = [
    { value: 'full', label: 'Full day' },
    { value: 'am', label: 'AM half' },
    { value: 'pm', label: 'PM half' },
  ];

  error = signal('');
  saving = signal(false);
  form: LeaveForm = blankForm();

  title = () => (this.entry() ? 'Edit leave' : 'Report leave');

  ngOnInit(): void {
    const e = this.entry();
    if (e) {
      this.form = { leave_type: e.leave_type, start_date: e.start_date, end_date: e.end_date, day_part: e.day_part, note: e.note };
    }
  }

  syncEnd(): void {
    if (this.form.end_date < this.form.start_date) {
      this.form = { ...this.form, end_date: this.form.start_date };
    }
  }

  async save(): Promise<void> {
    if (!this.form.start_date || !this.form.end_date) {
      this.error.set('Choose the dates first.');
      return;
    }
    const payload: LeaveForm =
      this.form.start_date !== this.form.end_date ? { ...this.form, day_part: 'full' } : { ...this.form };
    this.saving.set(true);
    this.error.set('');
    try {
      const cur = this.entry();
      await firstValueFrom(cur ? this.api.put(`/leave/${cur.id}`, payload) : this.api.post('/leave', payload));
      this.saved.emit();
    } catch (e: unknown) {
      this.error.set(saveErrorMessage(e));
    } finally {
      this.saving.set(false);
    }
  }
}

function blankForm(): LeaveForm {
  const today = isoDate(new Date());
  return { leave_type: 'annual', start_date: today, end_date: today, day_part: 'full', note: '' };
}

/** The API's own message when it gives one (string detail or first validation error). */
function saveErrorMessage(e: unknown): string {
  const body = (e as { error?: { error?: string; detail?: unknown } })?.error;
  const detail = body?.detail;
  const msg =
    body?.error ||
    (typeof detail === 'string' ? detail : Array.isArray(detail) ? (detail[0] as { msg?: string })?.msg : '');
  return msg || "Your leave wasn't saved. Check the dates and try again.";
}
