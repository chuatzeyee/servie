import { ChangeDetectionStrategy, Component, ElementRef, Signal, computed, effect, input, output, viewChild } from '@angular/core';
import { DIALOG_MOTION } from '../../shared/open-motion';

let nextId = 0;

/** What the dialog asks about, kept when it is no longer `now`: the dialog is still seen for a moment while it closes. */
export function askedAbout<T>(now: Signal<T | null>): Signal<T | null> {
  let last: T | null = null;
  return computed(() => (last = now() ?? last));
}

/**
 * Modal confirmation on the native <dialog>: focus is trapped by the browser, Esc cancels,
 * Cancel takes the initial focus so Enter never confirms a destructive action by accident.
 */
@Component({
  selector: 'app-settings-confirm',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // `title` is an input here; strip the native attribute so the host shows no browser tooltip.
  host: { '[attr.title]': 'null' },
  template: `
    <dialog #dialog [attr.aria-labelledby]="titleId" [attr.aria-describedby]="bodyId" (cancel)="onEsc($event)">
      <h2 [id]="titleId">{{ title() }}</h2>
      <div class="body" [id]="bodyId"><ng-content /></div>
      @if (error()) {<p class="error" role="alert">{{ error() }}</p>}
      <div class="actions">
        <button type="button" class="btn btn-ghost" autofocus [disabled]="busy()" (click)="cancelled.emit()">Cancel</button>
        <button type="button" class="btn" [class.btn-primary]="tone() === 'primary'" [class.btn-danger]="tone() === 'danger'"
          [disabled]="busy()" (click)="confirmed.emit()">
          {{ busy() ? busyLabel() : confirmLabel() }}
        </button>
      </div>
    </dialog>
  `,
  styles: [DIALOG_MOTION, `
    dialog {
      width: min(480px, calc(100vw - 32px)); padding: var(--s5); border: 1px solid var(--line-strong);
      border-radius: var(--r3); background: var(--popover); color: var(--ink);
      box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
    }
    dialog::backdrop { background: rgba(10, 8, 6, 0.6); }
    h2 { font-size: var(--t-h2); font-weight: 600; line-height: 1.3; }
    .body { margin-top: var(--s2); color: var(--ink-2); font-size: var(--t-body); line-height: 1.5; overflow-wrap: anywhere; }
    .error { margin: var(--s3) 0 0; color: var(--danger); font-size: var(--t-small); }
    .actions { display: flex; justify-content: flex-end; gap: var(--s2); margin-top: var(--s5); }
    /* phones: a bottom sheet with full-width actions, the decision on top and Cancel under the thumb */
    @media (max-width: 600px) {
      dialog {
        width: 100%; max-width: 100%; margin: auto 0 0; padding: var(--s5) var(--s4) calc(var(--s4) + env(safe-area-inset-bottom, 0px));
        border-bottom: 0; border-radius: 20px 20px 0 0; --away: translateY(100%); --away-o: 1;
      }
      .actions { flex-direction: column-reverse; }
      .actions .btn { width: 100%; }
    }
  `],
})
export class ConfirmDialogComponent {
  readonly open = input.required<boolean>();
  readonly title = input.required<string>();
  readonly confirmLabel = input('Confirm');
  readonly busyLabel = input('Working...');
  readonly tone = input<'primary' | 'danger'>('primary');
  readonly busy = input(false);
  readonly error = input('');
  readonly confirmed = output<void>();
  readonly cancelled = output<void>();

  protected readonly titleId = `settings-confirm-title-${nextId}`;
  protected readonly bodyId = `settings-confirm-body-${nextId++}`;
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    effect(() => {
      const el = this.dialog().nativeElement;
      if (this.open() && !el.open) el.showModal();
      if (!this.open() && el.open) el.close();
    });
  }

  /** Esc: let the parent decide (and never close mid-request). */
  protected onEsc(e: Event): void {
    e.preventDefault();
    if (!this.busy()) this.cancelled.emit();
  }
}
