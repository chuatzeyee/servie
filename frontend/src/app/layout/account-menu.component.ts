import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideChevronUp, lucideKeyRound, lucideLogOut, lucideMoon, lucideSun } from '@ng-icons/lucide';
import { AuthService } from '../core/auth.service';
import { ThemeService } from '../core/theme.service';
import { ACCOUNT_ITEM } from './password-dialog.component';

type MenuState = 'closed' | 'open' | 'closing';
const EXIT_MS = 140;

/**
 * Account button and menu. Desktop: the identity row at the foot of the sidebar, menu opens
 * upward; on the folded sidebar ([rail]) the avatar only, menu opening beside the rail.
 * <= 1000px: a round avatar in the top bar, menu drops from the top right corner,
 * fixed to the viewport so the top bar can never clip it.
 */
@Component({
  selector: 'app-account-menu',
  standalone: true,
  imports: [NgIcon],
  providers: [provideIcons({ lucideChevronUp, lucideKeyRound, lucideLogOut, lucideMoon, lucideSun })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'close()', '[class.rail]': 'rail()' },
  template: `
    <button
      type="button"
      class="who"
      (click)="toggle()"
      aria-haspopup="menu"
      [attr.aria-expanded]="state() === 'open'"
      aria-label="Account menu"
    >
      <span class="avatar" aria-hidden="true">{{ initials() }}</span>
      <span class="id">
        <span class="name">{{ auth.user()?.full_name }}</span>
        @if (auth.user()?.job_title; as title) {<span class="role">{{ title }}</span>}
      </span>
      <ng-icon class="caret" name="lucideChevronUp" size="16" aria-hidden="true" />
    </button>

    @if (state() !== 'closed') {
      <div class="scrim" (click)="close()"></div>
      <div class="menu" role="menu" [class.pop-in]="state() === 'open'" [class.pop-out]="state() === 'closing'">
        <div class="menu-id">
          <span class="name">{{ auth.user()?.full_name }}</span>
          @if (auth.user()?.job_title; as title) {<span class="role">{{ title }}</span>}
        </div>
        <button type="button" role="menuitem" class="item" (click)="askPassword()">
          <ng-icon name="lucideKeyRound" size="18" aria-hidden="true" /> {{ accountItem }}
        </button>
        <button type="button" role="menuitem" class="item" (click)="theme.toggle()">
          @if (theme.theme() === 'light') {
            <ng-icon name="lucideMoon" size="18" aria-hidden="true" /> Dark mode
          } @else {
            <ng-icon name="lucideSun" size="18" aria-hidden="true" /> Light mode
          }
        </button>
        <button type="button" role="menuitem" class="item out" (click)="auth.logout()">
          <ng-icon name="lucideLogOut" size="18" aria-hidden="true" /> Sign out
        </button>
      </div>
    }
  `,
  styles: `
    :host { position: relative; display: block; }
    .who {
      display: flex; align-items: center; gap: var(--s3); width: 100%; padding: var(--s2);
      border: 1px solid transparent; border-radius: var(--r3); background: none; color: var(--ink);
      text-align: left; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out), border-color var(--dur-1) var(--ease-out),
        box-shadow var(--dur-2) var(--ease-out), transform var(--dur-1) var(--ease-out);
    }
    .who:active { transform: scale(0.98); box-shadow: var(--neu-pressed); }
    /* held down while its menu is open, like a latched key in the sidebar */
    .who[aria-expanded='true'] { background: var(--well); border-color: var(--line); box-shadow: var(--neu-pressed); }
    .avatar {
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      width: 36px; height: 36px; border-radius: 50%;
      background: var(--duty-tint); color: var(--duty); border: 1px solid var(--duty-rim);
      font-size: 14px; font-weight: 650; letter-spacing: 0.02em;
    }
    .id { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { font-size: 15px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    .role { font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); line-height: 1.4; }
    .caret { color: var(--ink-4); flex-shrink: 0; transition: transform var(--dur-2) var(--ease-out); }
    .who[aria-expanded='true'] .caret { transform: rotate(180deg); }
    .scrim { position: fixed; inset: 0; z-index: var(--z-popover); }
    .menu {
      --pop-origin: bottom left; --pop-dy: 4px;
      position: absolute; left: 0; right: 0; bottom: calc(100% + 6px); z-index: calc(var(--z-popover) + 1);
      padding: var(--s1); background: var(--raise); border: 1px solid var(--line-strong); border-radius: var(--r3);
      box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
    }
    .menu-id { display: none; }
    .item {
      display: flex; align-items: center; gap: var(--s3); width: 100%; min-height: 44px; padding: 0 var(--s3);
      border: 0; border-radius: var(--r2); background: none; color: var(--ink); font-size: 15px; text-align: left; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out);
    }
    .item ng-icon { color: var(--ink-3); transition: transform var(--dur-2) var(--ease-key); }
    .item:active { background: var(--panel); }
    .item.out, .item.out ng-icon { color: var(--danger); }
    @media (hover: hover) {
      .who:not([aria-expanded='true']):hover { background: var(--raise); border-color: var(--line); box-shadow: var(--neu-key); }
      .item:hover { background: var(--panel); }
      .item:hover ng-icon { transform: scale(1.1); }
    }
    @media (min-width: 1001px) {
      /* the name and role hide while the row is narrow, so they never wrap as the sidebar folds */
      .who { container: who / inline-size; }
      :host(.rail) .who { padding-inline: 4px; }
      :host(.rail) .menu { position: fixed; left: calc(var(--rail-w, 75px) + var(--s2)); right: auto; bottom: var(--s2); width: 248px; }
      :host(.rail) .menu-id {
        display: flex; flex-direction: column; padding: var(--s2) var(--s3) var(--s3); margin-bottom: var(--s1);
        border-bottom: 1px solid var(--line-soft);
      }
    }
    @container who (max-width: 200px) {
      .id, .caret { display: none; }
    }
    @media (max-width: 1000px) {
      .who {
        justify-content: center; width: var(--ctl-h); height: var(--ctl-h); padding: 0; gap: 0;
        border: 1px solid var(--line); border-radius: 50%; background: var(--panel); box-shadow: var(--neu-key);
      }
      .who:active { transform: scale(0.97); box-shadow: var(--neu-pressed); }
      .who[aria-expanded='true'] { background: var(--well); box-shadow: var(--neu-pressed); }
      @media (hover: hover) {
        .who:not([aria-expanded='true']):hover { transform: translateY(-1px); }
        .who:active { transform: scale(0.97); }
      }
      .id, .caret { display: none; }
      .avatar { width: auto; height: auto; border: 0; background: none; color: var(--ink-2); font-size: 13px; }
      .menu {
        --pop-origin: top right; --pop-dy: -4px;
        position: fixed; left: auto; bottom: auto; width: 264px;
        top: calc(var(--mobile-top-h) + env(safe-area-inset-top, 0px) - 4px);
        right: max(var(--s3), env(safe-area-inset-right, 0px));
      }
      .menu-id {
        display: flex; flex-direction: column; padding: var(--s2) var(--s3) var(--s3); margin-bottom: var(--s1);
        border-bottom: 1px solid var(--line-soft);
      }
    }
  `,
})
export class AccountMenuComponent {
  /** the desktop sidebar is folded to its icon rail */
  readonly rail = input(false);
  readonly changePassword = output<void>();

  protected readonly accountItem = ACCOUNT_ITEM;
  protected readonly auth = inject(AuthService);
  protected readonly theme = inject(ThemeService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly state = signal<MenuState>('closed');

  protected readonly initials = computed(() =>
    (this.auth.user()?.full_name ?? '')
      .split(/\s+/)
      .map((w) => w[0] ?? '')
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  );

  constructor() {
    inject(Router)
      .events.pipe(
        filter((e) => e instanceof NavigationEnd),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.close());
  }

  toggle(): void {
    if (this.state() === 'open') {
      this.close();
      return;
    }
    this.state.set('open');
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.item')?.focus({ preventScroll: true }));
  }

  close(): void {
    if (this.state() !== 'open') {
      return;
    }
    this.state.set('closing');
    setTimeout(() => this.state.set('closed'), EXIT_MS);
  }

  protected askPassword(): void {
    this.close();
    this.changePassword.emit();
  }
}
