import { AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, inject, output, signal } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideX } from '@ng-icons/lucide';
import { SheetDragDirective } from '@app/core/sheet-drag.directive';
import { OrgProfileService } from '@app/core/org-profile.service';
import { parseErrorDetail } from '@app/features/admin/admin-error.util';
import { HostedService } from '@servie/admin/hosted.service';
import { moveTo } from '@servie/session/moves';
import { AuthService } from '@app/core/auth.service';

/* Takes the place of src/app/layout/password-dialog.component.ts, under its name: there are no passwords here,
   and the account menu opens a dialog about the account instead. */

export const ACCOUNT_ITEM = 'Your account';
const EXIT_MS = 240;

@Component({
  selector: 'app-password-dialog',
  standalone: true,
  imports: [NgIcon, SheetDragDirective],
  providers: [provideIcons({ lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()' },
  template: `
    <div class="sheet-scrim" [class.closing]="closing()" (click)="close()"></div>
    <div class="dlg sheet" [class.closing]="closing()" role="dialog" aria-modal="true" aria-labelledby="account-title" appSheetDrag (dismiss)="close()">
      <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
      <header data-drag-handle>
        <h2 id="account-title">Your account</h2>
        <button type="button" class="icon-btn" (click)="close()" aria-label="Close"><ng-icon name="lucideX" size="18" aria-hidden="true" /></button>
      </header>
      <p>{{ auth.user()?.email }}</p>
      <p class="hint">You sign in with Google. Closing this tab signs you out.</p>
      <div class="row"><span>Go to another organisation, or register one</span><a class="btn" href="#/organisations">Organisations</a></div>
      <div class="row">
        <span>Leave {{ org.profile().name }}. Everything you did there stays.</span>
        <button type="button" class="btn btn-danger" [disabled]="busy() || auth.viewingAs()" (click)="leave()">{{ busy() ? 'Leaving' : 'Leave' }}</button>
      </div>
      @if (error()) {<p class="bad" role="alert">{{ error() }}</p>}
      <p class="hint"><a href="#/privacy">Privacy notice</a> and <a href="#/terms">terms</a></p>
    </div>
  `,
  styles: `
    .dlg { display: flex; flex-direction: column; gap: var(--s3); }
    header { display: flex; align-items: center; justify-content: space-between; gap: var(--s3); }
    h2 { font-size: 20px; font-weight: 700; }
    p { margin: 0; font-size: 16px; overflow-wrap: anywhere; }
    .hint { color: var(--ink-3); font-size: 15px; }
    .row { display: flex; align-items: center; justify-content: space-between; gap: var(--s4); padding-top: var(--s3); border-top: 1px solid var(--line); font-size: 15.5px; line-height: 1.45; }
    .btn { flex: none; }
    .bad { color: var(--danger); font-size: 15px; }
    @media (min-width: 601px) {
      .dlg {
        left: 50%; right: auto; top: 50%; bottom: auto; width: min(480px, calc(100vw - 32px)); max-height: calc(100dvh - 64px);
        padding: var(--s5); border: 1px solid var(--line-strong); border-radius: var(--r3); transform: translate(-50%, -50%);
        animation: dlg-in var(--dur-2) var(--ease-out) backwards; box-shadow: 0 16px 40px rgba(0, 0, 0, 0.22);
      }
      .dlg.closing { animation: dlg-out var(--dur-1) var(--ease-in-out) forwards; }
      .sheet-grab { display: none; }
    }
    @keyframes dlg-in { from { opacity: 0; transform: translate(-50%, -48%); } }
    @keyframes dlg-out { to { opacity: 0; transform: translate(-50%, -48%); } }
  `,
})
export class PasswordDialogComponent implements AfterViewInit {
  readonly closed = output<void>();
  protected readonly auth = inject(AuthService);
  protected readonly org = inject(OrgProfileService);
  private readonly hosted = inject(HostedService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected readonly closing = signal(false);

  ngAfterViewInit(): void {
    this.host.nativeElement.querySelector<HTMLElement>('.icon-btn')?.focus({ preventScroll: true });
  }

  close(): void {
    if (this.closing()) return;
    this.closing.set(true);
    setTimeout(() => this.closed.emit(), EXIT_MS);
  }

  protected async leave(): Promise<void> {
    if (!confirm(`Leave ${this.org.profile().name}? You can only come back when an administrator lets you in again.`)) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.hosted.leave();
      moveTo({ address: null, path: '/organisations' });
    } catch (error) {
      this.error.set(parseErrorDetail(error) ?? 'You are still in this organisation. Try again.');
      this.busy.set(false);
    }
  }
}
