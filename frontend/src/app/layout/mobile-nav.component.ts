import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideKeyRound, lucideLayoutGrid, lucideLogOut, lucideX } from '@ng-icons/lucide';
import { AuthService } from '../core/auth.service';
import { SheetDragDirective } from '../core/sheet-drag.directive';
import { ACCOUNT_ITEM } from './password-dialog.component';
import { BAR_PATHS, NAV_ICONS, NavItem, isActive, visibleItems } from './nav-items';

type SheetState = 'closed' | 'open' | 'closing';
const EXIT_MS = 240;
const MORE_SLOT = BAR_PATHS.length;

/**
 * Phones and tablets (<= 1000px): a fixed bottom bar with five equal slots (Home, Tickets,
 * Board, Huddles, More). A single pill slides behind the active slot. More opens a bottom
 * sheet with every other destination plus the account actions.
 */
@Component({
  selector: 'app-mobile-nav',
  standalone: true,
  imports: [RouterLink, NgIcon, SheetDragDirective],
  providers: [provideIcons({ ...NAV_ICONS, lucideLayoutGrid, lucideKeyRound, lucideLogOut, lucideX })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown.escape)': 'closeMore()' },
  template: `
    <nav class="bar" aria-label="Main">
      <div class="slots">
        <span class="pill" [class.none]="activeSlot() < 0" [style.--slot]="activeSlot()" aria-hidden="true"></span>
        @for (item of barItems(); track item.path) {
          <a
            class="slot"
            [class.on]="on(item)"
            [class.tickets]="item.path === '/tickets'"
            [routerLink]="item.path"
            [attr.aria-current]="on(item) ? 'page' : null"
          >
            <span class="ico"><ng-icon [name]="item.icon" size="22" aria-hidden="true" /></span>
            <span class="lbl">{{ item.label }}</span>
          </a>
        }
        <button
          type="button"
          class="slot more"
          [class.on]="activeSlot() === 4"
          aria-haspopup="dialog"
          [attr.aria-expanded]="state() === 'open'"
          (click)="openMore()"
        >
          <span class="ico"><ng-icon name="lucideLayoutGrid" size="22" aria-hidden="true" /></span>
          <span class="lbl">More</span>
        </button>
      </div>
    </nav>

    @if (state() !== 'closed') {
      <div class="sheet-scrim" [class.closing]="state() === 'closing'" (click)="closeMore()"></div>
      <div
        class="sheet more-sheet"
        [class.closing]="state() === 'closing'"
        role="dialog"
        aria-modal="true"
        aria-label="More destinations and account"
        appSheetDrag
        (dismiss)="closeMore()"
      >
        <div class="sheet-grab" data-drag-handle aria-hidden="true"></div>
        <div class="who" data-drag-handle>
          <span class="avatar" aria-hidden="true">{{ initials() }}</span>
          <span class="id">
            <span class="name">{{ auth.user()?.full_name }}</span>
            @if (auth.user()?.job_title; as title) {<span class="role">{{ title }}</span>}
          </span>
          <button type="button" class="icon-btn" (click)="closeMore()" aria-label="Close">
            <ng-icon name="lucideX" size="18" aria-hidden="true" />
          </button>
        </div>
        <div class="grid">
          @for (item of moreItems(); track item.path; let i = $index) {
            <a
              class="tile enter"
              [style.--i]="i"
              [class.on]="on(item)"
              [routerLink]="item.path"
              [attr.aria-current]="on(item) ? 'page' : null"
              (click)="closeMore()"
            >
              <ng-icon [name]="item.icon" size="22" aria-hidden="true" />
              <span>{{ item.label }}</span>
            </a>
          }
        </div>
        <div class="acct">
          <button type="button" class="row" (click)="askPassword()">
            <ng-icon name="lucideKeyRound" size="18" aria-hidden="true" /> {{ accountItem }}
          </button>
          <button type="button" class="row out" (click)="auth.logout()">
            <ng-icon name="lucideLogOut" size="18" aria-hidden="true" /> Sign out
          </button>
        </div>
      </div>
    }
  `,
  styles: `
    :host { display: none; }
    @media (max-width: 1000px) { :host { display: block; } }
    .bar {
      position: fixed; left: 0; right: 0; bottom: 0; z-index: var(--z-nav);
      height: var(--above-nav);
      padding: 0 env(safe-area-inset-right, 0px) env(safe-area-inset-bottom, 0px) env(safe-area-inset-left, 0px);
      background: color-mix(in srgb, var(--panel) 95%, transparent);
      -webkit-backdrop-filter: blur(20px) saturate(1.2);
      backdrop-filter: blur(20px) saturate(1.2);
      border-top: 1px solid var(--line);
    }
    .slots {
      position: relative; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr));
      max-width: 560px; height: var(--mobile-nav-h); margin: 0 auto; padding: 0 4px;
    }
    /* one pill slides behind the active slot: a latched key pressed into the bar, as in the desktop sidebar */
    .pill {
      position: absolute; top: 7px; left: 4px; width: calc((100% - 8px) / 5); height: 30px;
      display: flex; justify-content: center; pointer-events: none;
      transform: translateX(calc(var(--slot, 0) * 100%));
      transition: transform var(--dur-3) var(--ease-out), opacity var(--dur-2) var(--ease-out);
    }
    .pill::before { content: ''; width: 58px; height: 100%; border-radius: 999px; background: var(--duty-tint); box-shadow: var(--neu-latched); }
    .pill.none { opacity: 0; }
    .slot {
      position: relative; display: flex; flex-direction: column; align-items: center; justify-content: flex-start;
      gap: 3px; min-width: 0; padding: 7px 2px 0; border: 0; background: none; cursor: pointer;
      color: var(--ink-3); font: 500 12px/16px var(--font-ui); text-decoration: none;
      transition: color var(--dur-2) var(--ease-out);
    }
    .ico {
      display: inline-flex; align-items: center; justify-content: center; width: 58px; height: 30px; border-radius: 999px;
      transition: transform var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out);
    }
    .ico ng-icon { transition: transform var(--dur-2) var(--ease-key), filter var(--dur-2) var(--ease-out); }
    .lbl { max-width: 100%; overflow: hidden; text-overflow: clip; white-space: nowrap; }
    .slot:active .ico { transform: scale(0.92); }
    .slot:not(.on):active .ico { box-shadow: var(--neu-pressed); }
    .slot.on { color: var(--duty); font-weight: 600; }
    /* Tickets is the app's centre of gravity: orange icon even when inactive */
    .slot.tickets { color: var(--ink-2); font-weight: 600; }
    .slot.tickets .ico { color: var(--duty); }
    .slot.tickets.on { color: var(--duty); }
    .slot:focus-visible { outline: none; }
    .slot:focus-visible .ico { outline: 2px solid var(--ring); outline-offset: 1px; }

    .who { display: flex; align-items: center; gap: var(--s3); padding: 0 0 var(--s4); }
    .avatar {
      display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      width: 44px; height: 44px; border-radius: 50%; border: 1px solid var(--line-strong);
      background: var(--raise); color: var(--ink); font-size: 15px; font-weight: 600;
    }
    .id { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .name { font-size: 16px; font-weight: 600; line-height: 1.3; overflow-wrap: anywhere; }
    .role { font-size: 12px; font-weight: 600; letter-spacing: 0.08em; text-transform: uppercase; color: var(--ink-3); }
    .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--s2); }
    .tile {
      display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
      min-height: 84px; padding: var(--s3) 6px; border-radius: var(--r3);
      border: 1px solid var(--line); background: var(--raise); color: var(--ink-2);
      font-size: 13px; font-weight: 500; text-align: center; box-shadow: var(--neu-key);
      transition: transform var(--dur-1) var(--ease-out), background-color var(--dur-1) var(--ease-out),
        border-color var(--dur-1) var(--ease-out), box-shadow var(--dur-1) var(--ease-out);
    }
    .tile ng-icon { color: var(--ink-3); transition: color var(--dur-1) var(--ease-out), transform var(--dur-2) var(--ease-key); }
    .tile:active { transform: scale(0.97); background: var(--well); box-shadow: var(--neu-pressed); }
    .tile.on { border-color: var(--ring); background: var(--duty-tint); box-shadow: var(--neu-latched); color: var(--ink); }
    .tile.on ng-icon { color: var(--duty); }
    .acct { display: flex; flex-direction: column; margin-top: var(--s4); padding-top: var(--s2); border-top: 1px solid var(--line-soft); }
    .row {
      display: flex; align-items: center; gap: var(--s3); min-height: 48px; padding: 0 var(--s2);
      border: 0; border-radius: var(--r2); background: none; color: var(--ink); font-size: 15px; text-align: left; cursor: pointer;
      transition: background-color var(--dur-1) var(--ease-out);
    }
    .row ng-icon { color: var(--ink-3); transition: transform var(--dur-2) var(--ease-key); }
    .row:active { background: var(--raise); }
    .row.out, .row.out ng-icon { color: var(--danger); }
    @media (hover: hover) {
      .slot:hover { color: var(--ink); }
      .tile:not(.on):hover { border-color: var(--line-strong); color: var(--ink); transform: translateY(-1px); }
      .tile:not(.on):hover ng-icon { transform: scale(1.1); }
      .tile:active { transform: scale(0.97); }
      .row:hover { background: var(--raise); }
      .row:hover ng-icon { transform: scale(1.1); }
    }
    @media (min-width: 601px) {
      .more-sheet { left: 50%; right: auto; width: 520px; margin-left: -260px; }
      .grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
    }
  `,
})
export class MobileNavComponent {
  /** current URL path (no query), owned by the shell */
  readonly path = input.required<string>();
  readonly changePassword = output<void>();

  protected readonly accountItem = ACCOUNT_ITEM;
  protected readonly auth = inject(AuthService);
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  protected readonly state = signal<SheetState>('closed');

  private readonly items = computed(() => visibleItems((m, level) => this.auth.can(m, level)));
  protected readonly barItems = computed(() => this.items().filter((i) => BAR_PATHS.includes(i.path)));
  protected readonly moreItems = computed(() => this.items().filter((i) => !BAR_PATHS.includes(i.path)));

  /** slot of the sliding pill: 0-3 bar items, 4 for More, -1 when nothing matches */
  protected readonly activeSlot = computed(() => {
    const path = this.path();
    const bar = this.barItems().findIndex((i) => isActive(i, path));
    if (bar >= 0) {
      return bar;
    }
    return this.moreItems().some((i) => isActive(i, path)) ? MORE_SLOT : -1;
  });

  protected readonly initials = computed(() =>
    (this.auth.user()?.full_name ?? '')
      .split(/\s+/)
      .map((w) => w[0] ?? '')
      .slice(0, 2)
      .join('')
      .toUpperCase(),
  );

  protected on(item: NavItem): boolean {
    return isActive(item, this.path());
  }

  openMore(): void {
    if (this.state() === 'open') {
      this.closeMore();
      return;
    }
    this.state.set('open');
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.more-sheet .tile')?.focus());
  }

  closeMore(): void {
    if (this.state() !== 'open') {
      return;
    }
    this.state.set('closing');
    setTimeout(() => {
      this.state.set('closed');
      this.host.nativeElement.querySelector<HTMLElement>('.slot.more')?.focus({ preventScroll: true });
    }, EXIT_MS);
  }

  protected askPassword(): void {
    this.closeMore();
    this.changePassword.emit();
  }
}
