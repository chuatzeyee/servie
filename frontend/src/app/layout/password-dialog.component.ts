import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { AuthService } from '../core/auth.service';
import { SheetDragDirective } from '../core/sheet-drag.directive';

/** What the account menu calls this dialog. Servie puts one about the account in this file's place. */
export const ACCOUNT_ITEM = 'Change password';
const MIN_LENGTH = 10;
const EXIT_MS = 240;

/** Change password: a centred dialog on desktop, a bottom sheet on phones (keyboard pushes it up). */
@Component({
  selector: 'app-password-dialog',
  standalone: true,
  imports: [FormsModule, NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    <div class="sheet-scrim" [class.closing]="closing()" (click)="close()"></div>
    <div
      class="dlg sheet"
      [class.closing]="closing()"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pw-title"
      appSheetDrag
      (dismiss)="close()"
    >
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <header class="head" data-drag-handle>
        <h2 id="pw-title">Change password</h2>
        <button type="button" class="icon-btn" (click)="close()" aria-label="Close">
          <ng-icon name="lucideX" size="18" aria-hidden="true" />
        </button>
      </header>
      <form class="body" (ngSubmit)="save()">
        <label class="field">
          <span>Current password</span>
          <input class="input" type="password" name="current" [(ngModel)]="current" autocomplete="current-password" />
        </label>
        <label class="field">
          <span>New password, at least {{ minLength }} characters</span>
          <input class="input" type="password" name="next" [(ngModel)]="next" autocomplete="new-password" />
        </label>
        @if (error()) {
          <p class="msg bad" role="alert">{{ error() }}</p>
        }
        @if (done()) {
          <p class="msg ok" role="status">Password changed. You are signed out everywhere else.</p>
        }
        <div class="actions">
          <button type="button" class="btn btn-lg" (click)="close()">Close</button>
          <button type="submit" class="btn btn-lg btn-primary" [disabled]="busy() || next.length < minLength || !current">
            {{ busy() ? 'Saving' : 'Change password' }}
          </button>
        </div>
      </form>
    </div>
  `,
  styles: `
    .dlg { display: flex; flex-direction: column; gap: var(--s3); }
    .head { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); }
    h2 { font-size: 18px; font-weight: 600; }
    .body { display: flex; flex-direction: column; gap: var(--s3); }
    .field { display: flex; flex-direction: column; gap: 6px; color: var(--ink-3); font-size: 13px; }
    .field .input { min-height: 44px; }
    .msg { margin: 0; font-size: 13px; }
    .bad { color: var(--danger); }
    .ok { color: var(--ok); }
    .actions { display: flex; justify-content: flex-end; gap: var(--s2); padding-top: var(--s1); }
    @media (min-width: 601px) {
      .dlg {
        left: 50%; right: auto; top: 50%; bottom: auto;
        width: min(440px, calc(100vw - 32px)); max-height: calc(100dvh - 64px);
        padding: var(--s5); border: 1px solid var(--line); border-radius: var(--r3);
        transform: translate(-50%, -50%);
        animation: dlg-in var(--dur-2) var(--ease-out) backwards;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.5);
      }
      .dlg.closing { animation: dlg-out var(--dur-1) var(--ease-in-out) forwards; }
      .sheet-grab { display: none; }
    }
    @media (max-width: 600px) {
      .actions .btn { flex: 1; }
    }
    @keyframes dlg-in { from { opacity: 0; transform: translate(-50%, -48%) scale(0.98); } }
    @keyframes dlg-out { to { opacity: 0; transform: translate(-50%, -48%) scale(0.98); } }
  `,
})
export class PasswordDialogComponent implements AfterViewInit {
  readonly closed = output<void>();

  private readonly auth = inject(AuthService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly minLength = MIN_LENGTH;
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly done = signal(false);
  protected readonly closing = signal(false);
  protected current = '';
  protected next = '';

  ngAfterViewInit(): void {
    this.host.nativeElement.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
  }

  close(): void {
    if (this.closing()) {
      return;
    }
    this.closing.set(true);
    setTimeout(() => this.closed.emit(), EXIT_MS);
  }

  async save(): Promise<void> {
    if (this.busy() || this.next.length < MIN_LENGTH || !this.current) {
      return;
    }
    this.busy.set(true);
    this.error.set('');
    this.done.set(false);
    try {
      await this.auth.changePassword(this.current, this.next);
      this.done.set(true);
      this.current = '';
      this.next = '';
    } catch (e: unknown) {
      const body = (e as { error?: { error?: string; detail?: string } })?.error;
      this.error.set(body?.error || body?.detail || 'Could not change the password.');
    } finally {
      this.busy.set(false);
    }
  }
}
